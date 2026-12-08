
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";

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
    TICKET_ACTIVITY_TYPES,
} from "../../src/constants/ticketActivity.constants.js";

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
    "concurrent ticket claims permit exactly one winner",
    async () => {
        const previousSecret = process.env.JWT_SECRET;

        process.env.JWT_SECRET =
            "isolated-ticket-claim-test-secret-2026";

        try {
            await withIsolatedReplicaSet(async () => {
                await initializeModels();

                const TicketActivity =
                    mongoose.model("TicketActivity");

                const password = "TestPassword123";

                // 1. Create two independent users.
                const userA = await createTestUser({
                    name: "Claim Agent A",
                    email: "claim-a@test.example",
                    password,
                });

                const userB = await createTestUser({
                    name: "Claim Agent B",
                    email: "claim-b@test.example",
                    password,
                });

                // 2. Create a shared workspace.
                const workspace = await createTestWorkspace({
                    name: "Concurrent Claim Workspace",
                    slug: "concurrent-claim-workspace",
                    createdBy: userA._id,
                });

                // 3. Both users are agents in the same workspace.
                await createTestMembership({
                    tenantId: workspace._id,
                    userId: userA._id,
                    role: MEMBERSHIP_ROLES.OWNER,
                });

                await createTestMembership({
                    tenantId: workspace._id,
                    userId: userB._id,
                    role: MEMBERSHIP_ROLES.AGENT,
                });

                // 4. Create a workspace customer.
                const customer = await Customer.create({
                    workspace: workspace._id,
                    name: "Concurrency Test Customer",
                    email: "customer@claim.example",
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

                    // 5. Authenticate both users independently.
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

                    const ticketsPath =
                        `/api/workspaces/${workspace.slug}/tickets`;

                    // Repeat the concurrency scenario.
                    const attempts = 5;

                    for (
                        let attempt = 1;
                        attempt <= attempts;
                        attempt++
                    ) {
                        // 6. Create a fresh unassigned ticket.
                        const ticket = await Ticket.create({
                            workspace: workspace._id,
                            ticketNumber: attempt,
                            customer: customer._id,
                            subject: `Concurrent claim test ${attempt}`,
                            description: "Testing concurrent ownership",
                            status: "open",
                            priority: "normal",
                            assignedTo: null,
                            createdBy: userA._id,
                        });

                        const claimPath =
                            `${ticketsPath}/${ticket._id}/claim`;

                        const activityCountBefore =
                            await TicketActivity.countDocuments({
                                type: TICKET_ACTIVITY_TYPES.ASSIGNED,
                            });

                        // 7. Submit both requests concurrently.
                        const [responseA, responseB] =
                            await Promise.all([
                                request(server)
                                    .patch(claimPath)
                                    .set("Cookie", cookieA)
                                    .send({
                                        assignedTo: String(userB._id),
                                    }),

                                request(server)
                                    .patch(claimPath)
                                    .set("Cookie", cookieB)
                                    .send({
                                        assignedTo: String(userA._id),
                                    }),
                            ]);

                        // 8. Exactly one success and one conflict.
                        const statuses = [
                            responseA.status,
                            responseB.status,
                        ].sort((a, b) => a - b);

                        assert.deepEqual(
                            statuses,
                            [200, 409],
                            JSON.stringify({
                                attempt,
                                responseA: responseA.body,
                                responseB: responseB.body,
                            })
                        );

                        // 9. Identify the winning agent.
                        const winnerId =
                            responseA.status === 200
                                ? String(userA._id)
                                : String(userB._id);

                        const winningResponse =
                            responseA.status === 200
                                ? responseA
                                : responseB;

                        const losingResponse =
                            responseA.status === 409
                                ? responseA
                                : responseB;

                        assert.equal(
                            winningResponse.body.success,
                            true
                        );

                        assert.equal(
                            losingResponse.body.success,
                            false
                        );

                        // Request-body manipulation must not
                        // override the authenticated identity.
                        assert.equal(
                            String(
                                winningResponse.body.data.ticket.assignedTo
                            ),
                            winnerId
                        );

                        // 10. Verify persisted ownership.
                        const persistedTicket =
                            await Ticket.findOne({
                                _id: ticket._id,
                                workspace: workspace._id,
                            }).lean();

                        assert.ok(persistedTicket);

                        assert.equal(
                            String(persistedTicket.assignedTo),
                            winnerId
                        );

                        assert.equal(
                            String(persistedTicket.assignedBy),
                            winnerId
                        );

                        assert.ok(
                            persistedTicket.assignedAt instanceof Date &&
                            Number.isFinite(
                                persistedTicket.assignedAt.getTime()
                            )
                        );

                        assert.equal(
                            persistedTicket.status,
                            "open"
                        );

                        // 11. Losing agent retries the claim.
                        const loserCookie =
                            responseA.status === 409
                                ? cookieA
                                : cookieB;

                        const retryResponse =
                            await request(server)
                                .patch(claimPath)
                                .set("Cookie", loserCookie);

                        assert.equal(
                            retryResponse.status,
                            409
                        );

                        // 12. Ownership must remain unchanged.
                        const finalTicket =
                            await Ticket.findById(ticket._id)
                                .lean();

                        assert.equal(
                            String(finalTicket.assignedTo),
                            winnerId
                        );

                        // 13. Only one assignment activity
                        // may have been persisted.
                        const activityCountAfter =
                            await TicketActivity.countDocuments({
                                type: TICKET_ACTIVITY_TYPES.ASSIGNED,
                            });

                        assert.equal(
                            activityCountAfter,
                            activityCountBefore + 1,
                            "Only the winning claim may record an assignment"
                        );

                        console.log(
                            `[CLAIM CONCURRENCY ${attempt}/${attempts}]`,
                            {
                                agentA: responseA.status,
                                agentB: responseB.status,
                                winner: winnerId,
                            }
                        );
                    }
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
