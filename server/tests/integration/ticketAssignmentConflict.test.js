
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
    "ticket assignment rejects stale ownership changes and preserves audit integrity",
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


                    const userAId = userA._id.toString();
                    const userBId = userB._id.toString();

                    const ticket = await Ticket.create({
                        workspace: workspace._id,
                        ticketNumber: 1,
                        customer: customer._id,

                        subject: "Assignment conflict integration test",

                        description: "Verify stale ownership protection.",

                        status: "open",
                        priority: "normal",
                        source: "internal",

                        assignedTo: null,
                        assignedAt: null,
                        assignedBy: null,

                        createdBy: userA._id,
                        updatedBy: userA._id,

                        lastActivityAt: new Date(),
                    });

                    const assignmentUrl =
                        `/api/workspaces/${workspace.slug}` +
                        `/tickets/${ticket._id}/assignment`;

                    const assignmentActivityModel =
                        mongoose.model("TicketActivity");


                    async function patchAssignment(cookie, input) {
                        return request(server)
                            .patch(assignmentUrl)
                            .set("Cookie", cookie)
                            .send(input);
                    }

                    async function readStoredTicket() {
                        const storedTicket = await Ticket.findById(
                            ticket._id
                        ).lean();

                        assert.ok(
                            storedTicket,
                            "Test ticket must exist"
                        );

                        return storedTicket;
                    }

                    async function countActivities() {
                        return assignmentActivityModel.countDocuments({});
                    }

                    async function assertAssignee(expectedUserId) {
                        const storedTicket =
                            await readStoredTicket();

                        assert.equal(
                            storedTicket.assignedTo?.toString() ?? null,
                            expectedUserId,
                            "Unexpected stored assignee"
                        );

                        return storedTicket;
                    }

                    function assertConflict(response) {
                        assert.equal(
                            response.status,
                            409,
                            JSON.stringify(response.body)
                        );

                        assert.equal(
                            response.body.success,
                            false
                        );

                        assert.equal(
                            response.body.code,
                            "TICKET_ASSIGNMENT_CONFLICT",
                            JSON.stringify(response.body)
                        );
                    }


                    // Test A — Valid initial assignment

                    const initialActivityCount =
                        await countActivities();

                    await assertAssignee(null);

                    const initialAssignment =
                        await patchAssignment(cookieA, {
                            assignedTo: userBId,
                            expectedAssignedTo: null,
                        });

                    assert.equal(
                        initialAssignment.status,
                        200,
                        JSON.stringify(initialAssignment.body)
                    );

                    assert.equal(
                        initialAssignment.body.success,
                        true
                    );

                    const assignedTicket =
                        await assertAssignee(userBId);

                    assert.ok(
                        assignedTicket.assignedAt
                    );

                    assert.equal(
                        assignedTicket.assignedBy?.toString(),
                        userAId
                    );

                    assert.equal(
                        await countActivities(),
                        initialActivityCount + 1
                    );

                    console.log(
                        "[PASS] Valid initial assignment"
                    );


                    // Test B — Reject stale reassignment

                    const beforeStaleReassignment =
                        await readStoredTicket();

                    const beforeStaleReassignmentCount =
                        await countActivities();

                    const staleReassignment =
                        await patchAssignment(cookieA, {
                            assignedTo: userAId,
                            expectedAssignedTo: null,
                        });

                    assertConflict(staleReassignment);

                    await assertAssignee(userBId);

                    assert.deepEqual(
                        await readStoredTicket(),
                        beforeStaleReassignment,
                        "Rejected reassignment must not modify the ticket"
                    );

                    assert.equal(
                        await countActivities(),
                        beforeStaleReassignmentCount,
                        "Rejected reassignment must not create audit activity"
                    );

                    console.log(
                        "[PASS] Stale reassignment rejected"
                    );


                    // Test C — Valid reassignment

                    const validReassignment =
                        await patchAssignment(cookieA, {
                            assignedTo: userAId,
                            expectedAssignedTo: userBId,
                        });

                    assert.equal(
                        validReassignment.status,
                        200,
                        JSON.stringify(validReassignment.body)
                    );

                    assert.equal(
                        validReassignment.body.success,
                        true
                    );

                    const reassignedTicket =
                        await assertAssignee(userAId);

                    assert.ok(
                        reassignedTicket.assignedAt
                    );

                    assert.equal(
                        reassignedTicket.assignedBy?.toString(),
                        userAId
                    );

                    assert.equal(
                        await countActivities(),
                        initialActivityCount + 2
                    );

                    console.log(
                        "[PASS] Valid reassignment"
                    );


                    // Test D — Reject stale unassignment

                    const beforeStaleUnassignment =
                        await readStoredTicket();

                    const beforeStaleUnassignmentCount =
                        await countActivities();

                    const staleUnassignment =
                        await patchAssignment(cookieA, {
                            assignedTo: null,
                            expectedAssignedTo: userBId,
                        });

                    assertConflict(staleUnassignment);

                    await assertAssignee(userAId);

                    assert.deepEqual(
                        await readStoredTicket(),
                        beforeStaleUnassignment,
                        "Rejected unassignment must not modify the ticket"
                    );

                    assert.equal(
                        await countActivities(),
                        beforeStaleUnassignmentCount,
                        "Rejected unassignment must not create audit activity"
                    );

                    console.log(
                        "[PASS] Stale unassignment rejected"
                    );


                    // Test E — Reject malformed expected assignee

                    const beforeInvalidRequest =
                        await readStoredTicket();

                    const beforeInvalidRequestCount =
                        await countActivities();

                    const invalidAssignment =
                        await patchAssignment(cookieA, {
                            assignedTo: null,
                            expectedAssignedTo: "invalid-user-id",
                        });

                    assert.equal(
                        invalidAssignment.status,
                        400,
                        JSON.stringify(invalidAssignment.body)
                    );

                    assert.equal(
                        invalidAssignment.body.success,
                        false
                    );

                    await assertAssignee(userAId);

                    assert.deepEqual(
                        await readStoredTicket(),
                        beforeInvalidRequest,
                        "Invalid request must not modify the ticket"
                    );

                    assert.equal(
                        await countActivities(),
                        beforeInvalidRequestCount
                    );

                    console.log(
                        "[PASS] Invalid expected assignee rejected"
                    );


                    // Test F — Valid unassignment

                    const validUnassignment =
                        await patchAssignment(cookieA, {
                            assignedTo: null,
                            expectedAssignedTo: userAId,
                        });

                    assert.equal(
                        validUnassignment.status,
                        200,
                        JSON.stringify(validUnassignment.body)
                    );

                    assert.equal(
                        validUnassignment.body.success,
                        true
                    );

                    const unassignedTicket =
                        await assertAssignee(null);

                    assert.equal(
                        unassignedTicket.assignedAt,
                        null
                    );

                    assert.equal(
                        unassignedTicket.assignedBy,
                        null
                    );

                    assert.equal(
                        unassignedTicket.status,
                        "open"
                    );

                    assert.equal(
                        await countActivities(),
                        initialActivityCount + 3
                    );

                    console.log(
                        "[PASS] Valid unassignment"
                    );

                    // Test G — Concurrent assignment protection

                    const beforeRaceActivityCount =
                        await countActivities();

                    await assertAssignee(null);


                    const [responseA, responseB] =
                        await Promise.all([
                            patchAssignment(cookieA, {
                                assignedTo: userAId,
                                expectedAssignedTo: null,
                            }),

                            patchAssignment(cookieB, {
                                assignedTo: userBId,
                                expectedAssignedTo: null,
                            }),
                        ]);


                    const responseStatuses = [
                        responseA.status,
                        responseB.status,
                    ].sort((a, b) => a - b);

                    assert.deepEqual(
                        responseStatuses,
                        [200, 409],
                        "Exactly one assignment request must succeed"
                    );


                    const winnerIsA =
                        responseA.status === 200;

                    const winningUserId =
                        winnerIsA ? userAId : userBId;

                    const winningResponse =
                        winnerIsA ? responseA : responseB;

                    const losingResponse =
                        winnerIsA ? responseB : responseA;


                    assertConflict(losingResponse);

                    assert.equal(
                        winningResponse.body.success,
                        true
                    );

                    assert.equal(
                        winningResponse.body.data.ticket.assignedTo,
                        winningUserId
                    );


                    const finalTicket =
                        await assertAssignee(winningUserId);

                    assert.equal(
                        finalTicket.assignedBy?.toString(),
                        winningUserId
                    );

                    assert.ok(
                        finalTicket.assignedAt
                    );

                    assert.equal(
                        finalTicket.status,
                        "open"
                    );


                    assert.equal(
                        await countActivities(),
                        beforeRaceActivityCount + 1,
                        "Only the winning request may create audit activity"
                    );

                    console.log(
                        "[PASS] Concurrent assignment protection",
                        {
                            responseA: responseA.status,
                            responseB: responseB.status,
                            winner: winnerIsA
                                ? "User A"
                                : "User B",
                        }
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
