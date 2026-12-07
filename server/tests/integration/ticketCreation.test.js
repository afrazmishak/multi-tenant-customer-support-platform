
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import request from "supertest";

import app from "../../src/app.js";

import Customer from "../../src/models/Customer.js";
import Ticket from "../../src/models/Ticket.js";

import {
    initializeModels,
} from "../../src/models/index.js";

import {
    MEMBERSHIP_ROLES,
} from "../../src/constants/membership.constants.js";

import {
    initializeSocketServer,
} from "../../src/socket/socket.js";

import {
    withIsolatedReplicaSet,
} from "../helpers/withIsolatedReplicaSet.js";

import {
    createTestUser,
    createTestWorkspace,
    createTestMembership,
} from "../helpers/createTestWorkspace.js";


async function loginAndGetCookie(server, email, password) {
    const response = await request(server)
        .post("/api/auth/login")
        .send({ email, password });

    assert.equal(
        response.status,
        200,
        JSON.stringify(response.body)
    );

    const cookies = response.headers["set-cookie"];

    assert.ok(
        Array.isArray(cookies) && cookies.length > 0,
        "Login must return an authentication cookie"
    );

    return cookies[0].split(";")[0];
}


test(
    "authenticated ticket creation enforces customer and workspace isolation",
    async () => {
        const previousSecret = process.env.JWT_SECRET;

        process.env.JWT_SECRET =
            "isolated-ticket-creation-test-secret-2026";

        try {
            await withIsolatedReplicaSet(async () => {
                await initializeModels();

                const password = "TestPassword123";

                // Create two independent workspace owners.
                const userA = await createTestUser({
                    name: "Ticket Creation Owner A",
                    email: "creation-a@test.example",
                    password,
                });

                const userB = await createTestUser({
                    name: "Ticket Creation Owner B",
                    email: "creation-b@test.example",
                    password,
                });

                // Create independent workspaces.
                const workspaceA = await createTestWorkspace({
                    name: "Ticket Creation Workspace A",
                    slug: "ticket-creation-a",
                    createdBy: userA._id,
                });

                const workspaceB = await createTestWorkspace({
                    name: "Ticket Creation Workspace B",
                    slug: "ticket-creation-b",
                    createdBy: userB._id,
                });

                await createTestMembership({
                    tenantId: workspaceA._id,
                    userId: userA._id,
                    role: MEMBERSHIP_ROLES.OWNER,
                });

                await createTestMembership({
                    tenantId: workspaceB._id,
                    userId: userB._id,
                    role: MEMBERSHIP_ROLES.OWNER,
                });

                // Create a customer belonging only to A.
                const customerA = await Customer.create({
                    workspace: workspaceA._id,
                    name: "Alice Customer",
                    email: "alice@creation.example",
                    createdBy: userA._id,
                });

                const server = http.createServer(app);

                const ioServer =
                    initializeSocketServer(server);

                try {
                    await new Promise((resolve, reject) => {
                        server.once("error", reject);

                        server.listen(0, "127.0.0.1", () => {
                            server.off("error", reject);
                            resolve();
                        });
                    });

                    const cookieA = await loginAndGetCookie(
                        server,
                        userA.email,
                        password
                    );

                    const cookieB = await loginAndGetCookie(
                        server,
                        userB.email,
                        password
                    );

                    const workspacePathA =
                        `/api/workspaces/${workspaceA.slug}`;

                    const workspacePathB =
                        `/api/workspaces/${workspaceB.slug}`;

                    const ticketsPathA =
                        `${workspacePathA}/tickets`;

                    const ticketsPathB =
                        `${workspacePathB}/tickets`;

                    const payload = {
                        customerId: String(customerA._id),
                        subject: "Customer cannot access dashboard",
                        description: "Dashboard access is failing.",
                        priority: "high",
                    };

                    // TEST 1: Authentication is required.
                    const anonymousResponse =
                        await request(server)
                            .post(ticketsPathA)
                            .send(payload);

                    assert.equal(
                        anonymousResponse.status,
                        401
                    );

                    // TEST 2: Authorized ticket creation.
                    const createdResponse =
                        await request(server)
                            .post(ticketsPathA)
                            .set("Cookie", cookieA)
                            .send(payload);

                    assert.equal(
                        createdResponse.status,
                        201,
                        JSON.stringify(createdResponse.body)
                    );

                    const createdTicket =
                        createdResponse.body.data.ticket;

                    assert.ok(createdTicket._id);

                    assert.equal(
                        createdTicket.subject,
                        payload.subject
                    );

                    assert.equal(
                        createdTicket.priority,
                        "high"
                    );

                    assert.equal(
                        createdTicket.status,
                        "open"
                    );

                    assert.equal(
                        String(createdTicket.customer),
                        String(customerA._id)
                    );

                    const ticketId = createdTicket._id;

                    // TEST 3: Confirm database persistence.
                    const persistedTicket =
                        await Ticket.findOne({
                            _id: ticketId,
                            workspace: workspaceA._id,
                        }).lean();

                    assert.ok(persistedTicket);

                    assert.equal(
                        String(persistedTicket.createdBy),
                        String(userA._id)
                    );

                    // TEST 4: Authorized ticket retrieval.
                    const detailsResponse =
                        await request(server)
                            .get(`${ticketsPathA}/${ticketId}`)
                            .set("Cookie", cookieA);

                    assert.equal(
                        detailsResponse.status,
                        200
                    );

                    assert.equal(
                        detailsResponse.body.data.ticket.customer.name,
                        customerA.name
                    );

                    // TEST 5: Workspace B cannot use Customer A.
                    const foreignCustomerResponse =
                        await request(server)
                            .post(ticketsPathB)
                            .set("Cookie", cookieB)
                            .send(payload);

                    assert.equal(
                        foreignCustomerResponse.status,
                        404
                    );

                    // TEST 6: User B cannot create tickets in A.
                    const unauthorizedResponse =
                        await request(server)
                            .post(ticketsPathA)
                            .set("Cookie", cookieB)
                            .send(payload);

                    assert.equal(
                        unauthorizedResponse.status,
                        403
                    );

                    // TEST 7: Ticket IDs cannot bypass isolation.
                    const foreignTicketResponse =
                        await request(server)
                            .get(`${ticketsPathB}/${ticketId}`)
                            .set("Cookie", cookieB);

                    assert.equal(
                        foreignTicketResponse.status,
                        404
                    );

                    // Archive the customer using the existing API.
                    const archiveResponse =
                        await request(server)
                            .delete(
                                `${workspacePathA}/customers/${customerA._id}`
                            )
                            .set("Cookie", cookieA);

                    assert.ok(
                        [200, 204].includes(archiveResponse.status),
                        JSON.stringify(archiveResponse.body)
                    );

                    const archivedCustomer =
                        await Customer.findById(customerA._id)
                            .lean();

                    assert.equal(
                        archivedCustomer.isArchived,
                        true
                    );

                    // TEST 8: Archived customer cannot create tickets.
                    const archivedResponse =
                        await request(server)
                            .post(ticketsPathA)
                            .set("Cookie", cookieA)
                            .send(payload);

                    assert.equal(
                        archivedResponse.status,
                        404
                    );

                    // TEST 9: Historical customer details remain available.
                    const historicalResponse =
                        await request(server)
                            .get(`${ticketsPathA}/${ticketId}`)
                            .set("Cookie", cookieA);

                    assert.equal(
                        historicalResponse.status,
                        200
                    );

                    assert.equal(
                        historicalResponse.body.data.ticket.customer.name,
                        customerA.name
                    );

                    // TEST 10: Verify inbox enrichment over HTTP.
                    const queueResponse =
                        await request(server)
                            .get(`${ticketsPathA}?view=all`)
                            .set("Cookie", cookieA);

                    assert.equal(
                        queueResponse.status,
                        200
                    );

                    const listedTicket =
                        queueResponse.body.data.tickets.find(
                            (ticket) =>
                                String(ticket._id) === String(ticketId)
                        );

                    assert.ok(listedTicket);

                    assert.deepEqual(
                        listedTicket.customerSummary,
                        {
                            name: customerA.name,
                            email: customerA.email,
                        }
                    );

                    // TEST 11: Workspace B must have no tickets.
                    const queueResponseB =
                        await request(server)
                            .get(`${ticketsPathB}?view=all`)
                            .set("Cookie", cookieB);

                    assert.equal(queueResponseB.status, 200);

                    assert.equal(
                        queueResponseB.body.data.pagination.totalTickets,
                        0
                    );

                    // Only the authorized creation may persist.
                    assert.equal(
                        await Ticket.countDocuments({}),
                        1,
                        "Rejected requests must not create tickets"
                    );

                } finally {
                    await new Promise((resolve) => {
                        ioServer.close(resolve);
                    });
                }
            });
        } finally {
            if (previousSecret === undefined) {
                delete process.env.JWT_SECRET;
            } else {
                process.env.JWT_SECRET = previousSecret;
            }
        }
    }
);
