import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import request from "supertest";

import app from "../../src/app.js";
import Customer from "../../src/models/Customer.js";
import Ticket from "../../src/models/Ticket.js";
import Membership from "../../src/models/Membership.js";

import { initializeModels } from "../../src/models/index.js";

import {
    MEMBERSHIP_ROLES,
    MEMBERSHIP_STATUSES,
} from "../../src/constants/membership.constants.js";

import {
    TICKET_STATUSES,
} from "../../src/constants/ticket.constants.js";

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


const WORKLOAD_KEYS = [
    "active",
    "open",
    "inProgress",
    "waitingOnCustomer",
];


function counts(
    open = 0,
    inProgress = 0,
    waitingOnCustomer = 0
) {
    return {
        active:
            open + inProgress + waitingOnCustomer,

        open,
        inProgress,
        waitingOnCustomer,
    };
}

function assertWorkloadReconciliation(workload) {
    assert.ok(
        workload &&
        typeof workload === "object"
    );

    assert.ok(
        Array.isArray(workload.members)
    );

    const groups = [
        workload.totals,
        workload.unassigned,
        workload.eligibleAssigned,
        workload.unavailableAssigned,
        ...workload.members,
    ];

    for (const group of groups) {
        assert.ok(
            group &&
            typeof group === "object"
        );

        for (const key of WORKLOAD_KEYS) {
            assert.ok(
                Number.isInteger(group[key]) &&
                group[key] >= 0,

                `Invalid workload counter: ${key}`
            );
        }

        assert.equal(
            group.active,

            group.open +
                group.inProgress +
                group.waitingOnCustomer
        );
    }

    for (const key of WORKLOAD_KEYS) {
        assert.equal(
            workload.totals[key],

            workload.eligibleAssigned[key] +
                workload.unassigned[key] +
                workload.unavailableAssigned[key],

            `Workload reconciliation failed: ${key}`
        );

        assert.equal(
            workload.members.reduce(
                (total, member) =>
                    total + member[key],
                0
            ),

            workload.eligibleAssigned[key],

            `Member workload reconciliation failed: ${key}`
        );
    }

    const ids = workload.members.map(
        (member) => {
            assert.equal(
                typeof member.userId,
                "string"
            );

            assert.match(
                member.userId,
                /^[a-f0-9]{24}$/i
            );

            return member.userId;
        }
    );

    assert.equal(
        new Set(ids).size,
        ids.length,
        "Duplicate member IDs"
    );
}

function assertWorkload(actual, expected) {
    assertWorkloadReconciliation(actual);

    for (const key of [
        "totals",
        "unassigned",
        "eligibleAssigned",
        "unavailableAssigned",
    ]) {
        assert.deepEqual(
            actual[key],
            expected[key],
            `Unexpected ${key}`
        );
    }

    assert.equal(
        actual.members.length,
        expected.members.length
    );

    const actualMembers = new Map(
        actual.members.map(
            (member) => [
                member.userId,
                member,
            ]
        )
    );

    for (const member of expected.members) {
        assert.deepEqual(
            actualMembers.get(member.userId),
            member,
            `Unexpected workload for member ${member.userId}`
        );
    }
}

function memberExpected(
    user,
    role,
    workload = counts()
) {
    return {
        userId: user._id.toString(),
        role,
        ...workload,
    };
}

function assertSuccess(response) {
    assert.equal(
        response.status,
        200,
        JSON.stringify(response.body)
    );

    assert.equal(
        response.body.success,
        true
    );
}

function assertErrorResponse(response, status) {
    assert.equal(
        response.status,
        status,
        JSON.stringify(response.body)
    );

    assert.equal(
        response.body.success,
        false
    );

    assert.equal(
        response.body.data?.workload,
        undefined
    );
}

async function loginAndGetCookie(
    server,
    email,
    password
) {
    const response = await request(server)
        .post("/api/auth/login")
        .send({
            email,
            password,
        });

    assertSuccess(response);

    const cookies =
        response.headers["set-cookie"];

    assert.ok(
        Array.isArray(cookies) &&
        cookies.length > 0
    );

    const sessionCookie =
        cookies.find(
            (cookie) =>
                cookie.startsWith(
                    "support_session="
                )
        );

    return (
        sessionCookie ?? cookies[0]
    ).split(";")[0];
}

function ticketRoot(workspace) {
    return `/api/workspaces/${workspace.slug}/tickets`;
}

async function seedTicket({
    workspace,
    customer,
    creator,
    ticketNumber,
    status,
    assignee = null,
}) {
    const now = new Date();

    const resolved =
        status === TICKET_STATUSES.RESOLVED ||
        status === TICKET_STATUSES.CLOSED;

    const closed =
        status === TICKET_STATUSES.CLOSED;

    return Ticket.create({
        workspace: workspace._id,
        ticketNumber,
        customer: customer._id,

        subject:
            `Workload fixture ${ticketNumber}`,

        description:
            "Deterministic workload integration fixture.",

        status,
        priority: "normal",
        source: "internal",

        assignedTo:
            assignee?._id ?? null,

        assignedAt:
            assignee ? now : null,

        assignedBy:
            assignee ? creator._id : null,

        createdBy: creator._id,
        updatedBy: creator._id,

        lastActivityAt: now,

        resolvedAt:
            resolved ? now : null,

        resolvedBy:
            resolved ? creator._id : null,

        resolutionSummary:
            resolved
                ? "Resolved test fixture."
                : null,

        closedAt:
            closed ? now : null,

        closedBy:
            closed ? creator._id : null,
    });
}

test(
    "workspace workload counts reconcile across assignments, lifecycle changes and tenant authorization",

    async () => {
        const previousSecret =
            process.env.JWT_SECRET;

        process.env.JWT_SECRET =
            "isolated-ticket-workload-test-secret-2026";

        try {
            await withIsolatedReplicaSet(
                async () => {
                    await initializeModels();

                    const password =
                        "TestPassword123";

                    const roles =
                        MEMBERSHIP_ROLES;

                    const statuses =
                        TICKET_STATUSES;


                    // 1. Create test users

                    async function makeUser(label) {
                        return createTestUser({
                            name:
                                `Workload ${label}`,

                            email:
                                `workload-${label
                                    .toLowerCase()
                                    .replaceAll(" ", "-")}@test.example`,

                            password,
                        });
                    }

                    const ownerA =
                        await makeUser("Owner A");

                    const adminA =
                        await makeUser("Admin A");

                    const agentA =
                        await makeUser("Agent A");

                    const agentB =
                        await makeUser("Agent B");

                    const agentC =
                        await makeUser("Agent C");

                    const agentD =
                        await makeUser("Agent D");

                    const ownerB =
                        await makeUser("Owner B");


                    // 2. Create isolated workspaces

                    const workspaceA =
                        await createTestWorkspace({
                            name:
                                "Workload Workspace A",

                            slug:
                                "workload-workspace-a",

                            createdBy:
                                ownerA._id,
                        });

                    const workspaceB =
                        await createTestWorkspace({
                            name:
                                "Workload Workspace B",

                            slug:
                                "workload-workspace-b",

                            createdBy:
                                ownerB._id,
                        });

                    const emptyWorkspace =
                        await createTestWorkspace({
                            name:
                                "Workload Empty Workspace",

                            slug:
                                "workload-empty-workspace",

                            createdBy:
                                ownerB._id,
                        });


                    // 3. Create workspace memberships

                    async function addMember(
                        workspace,
                        user,
                        role
                    ) {
                        await createTestMembership({
                            tenantId:
                                workspace._id,

                            userId:
                                user._id,

                            role,
                        });
                    }

                    await addMember(
                        workspaceA,
                        ownerA,
                        roles.OWNER
                    );

                    await addMember(
                        workspaceA,
                        adminA,
                        roles.ADMIN
                    );

                    await addMember(
                        workspaceA,
                        agentA,
                        roles.AGENT
                    );

                    await addMember(
                        workspaceA,
                        agentB,
                        roles.AGENT
                    );

                    await addMember(
                        workspaceA,
                        agentC,
                        roles.AGENT
                    );

                    await addMember(
                        workspaceA,
                        agentD,
                        roles.AGENT
                    );

                    await addMember(
                        workspaceB,
                        ownerB,
                        roles.OWNER
                    );

                    await addMember(
                        emptyWorkspace,
                        ownerB,
                        roles.OWNER
                    );


                    // Test non-assignable roles,
                    // if the application defines any.

                    const allowedRoles =
                        new Set([
                            roles.OWNER,
                            roles.ADMIN,
                            roles.AGENT,
                        ]);

                    const deniedRole =
                        Object.values(roles).find(
                            (role) =>
                                typeof role === "string" &&
                                !allowedRoles.has(role)
                        );

                    const restrictedUser =
                        deniedRole
                            ? await makeUser(
                                "Restricted Member"
                            )
                            : null;

                    if (restrictedUser) {
                        await addMember(
                            workspaceA,
                            restrictedUser,
                            deniedRole
                        );
                    }


                    // 4. Create workspace customers

                    const customerA =
                        await Customer.create({
                            workspace:
                                workspaceA._id,

                            name:
                                "Workload Customer A",

                            email:
                                "customer-a@workload.example",

                            createdBy:
                                ownerA._id,
                        });

                    const customerB =
                        await Customer.create({
                            workspace:
                                workspaceB._id,

                            name:
                                "Workload Customer B",

                            email:
                                "customer-b@workload.example",

                            createdBy:
                                ownerB._id,
                        });


                    // 5. Create Workspace A tickets

                    const fixturesA = [
                        [
                            statuses.OPEN,
                            agentA,
                        ],
                        [
                            statuses.OPEN,
                            agentA,
                        ],
                        [
                            statuses.IN_PROGRESS,
                            agentA,
                        ],
                        [
                            statuses.IN_PROGRESS,
                            agentB,
                        ],
                        [
                            statuses.WAITING_ON_CUSTOMER,
                            agentB,
                        ],
                        [
                            statuses.OPEN,
                            null,
                        ],
                        [
                            statuses.OPEN,
                            null,
                        ],
                        [
                            statuses.OPEN,
                            agentD,
                        ],
                        [
                            statuses.RESOLVED,
                            agentA,
                        ],
                        [
                            statuses.CLOSED,
                            agentB,
                        ],
                    ];

                    const ticketsA = [];

                    for (
                        const [index, fixture]
                        of fixturesA.entries()
                    ) {
                        ticketsA.push(
                            await seedTicket({
                                workspace:
                                    workspaceA,

                                customer:
                                    customerA,

                                creator:
                                    ownerA,

                                ticketNumber:
                                    index + 1,

                                status:
                                    fixture[0],

                                assignee:
                                    fixture[1],
                            })
                        );
                    }


                    // 6. Create Workspace B tickets

                    await seedTicket({
                        workspace:
                            workspaceB,

                        customer:
                            customerB,

                        creator:
                            ownerB,

                        ticketNumber: 1,

                        status:
                            statuses.OPEN,

                        assignee:
                            ownerB,
                    });

                    await seedTicket({
                        workspace:
                            workspaceB,

                        customer:
                            customerB,

                        creator:
                            ownerB,

                        ticketNumber: 2,

                        status:
                            statuses.OPEN,
                    });


                    // 7. Initialize HTTP and Socket.IO

                    const server =
                        http.createServer(app);

                    const ioServer =
                        initializeSocketServer(
                            server
                        );

                    try {
                        await new Promise(
                            (resolve, reject) => {
                                server.once(
                                    "error",
                                    reject
                                );

                                server.listen(
                                    0,
                                    "127.0.0.1",

                                    () => {
                                        server.off(
                                            "error",
                                            reject
                                        );

                                        resolve();
                                    }
                                );
                            }
                        );


                        // 8. Authenticate test users

                        const ownerCookie =
                            await loginAndGetCookie(
                                server,
                                ownerA.email,
                                password
                            );

                        const adminCookie =
                            await loginAndGetCookie(
                                server,
                                adminA.email,
                                password
                            );

                        const agentCookie =
                            await loginAndGetCookie(
                                server,
                                agentB.email,
                                password
                            );

                        const inactiveCookie =
                            await loginAndGetCookie(
                                server,
                                agentD.email,
                                password
                            );

                        const foreignCookie =
                            await loginAndGetCookie(
                                server,
                                ownerB.email,
                                password
                            );

                        const restrictedCookie =
                            restrictedUser
                                ? await loginAndGetCookie(
                                    server,
                                    restrictedUser.email,
                                    password
                                )
                                : null;


                        // 9. Simulate inactive membership

                        const inactiveStatus =
                            MEMBERSHIP_STATUSES.SUSPENDED ??
                            MEMBERSHIP_STATUSES.INACTIVE ??
                            MEMBERSHIP_STATUSES.REMOVED ??
                            Object.values(
                                MEMBERSHIP_STATUSES
                            ).find(
                                (value) =>
                                    typeof value === "string" &&
                                    value !==
                                        MEMBERSHIP_STATUSES.ACTIVE
                            );

                        assert.ok(
                            inactiveStatus &&
                            inactiveStatus !==
                                MEMBERSHIP_STATUSES.ACTIVE,

                            "The membership model must define a non-active status"
                        );

                        const inactiveMembership =
                            await Membership.updateOne(
                                {
                                    tenantId:
                                        workspaceA._id,

                                    userId:
                                        agentD._id,
                                },
                                {
                                    $set: {
                                        status:
                                            inactiveStatus,
                                    },
                                },
                                {
                                    runValidators: true,
                                }
                            );

                        assert.equal(
                            inactiveMembership.matchedCount,
                            1
                        );

                        assert.equal(
                            inactiveMembership.modifiedCount,
                            1
                        );


                        // 10. Prepare request helpers

                        const rootA =
                            ticketRoot(workspaceA);

                        const rootB =
                            ticketRoot(workspaceB);

                        const rootEmpty =
                            ticketRoot(emptyWorkspace);

                        const mutableTicket =
                            ticketsA[5];

                        const mutableId =
                            mutableTicket._id.toString();

                        const agentAId =
                            agentA._id.toString();

                        const agentBId =
                            agentB._id.toString();


                        async function readWorkload(
                            root,
                            cookie
                        ) {
                            const response =
                                await request(server)
                                    .get(
                                        `${root}/workload`
                                    )
                                    .set(
                                        "Cookie",
                                        cookie
                                    );

                            assertSuccess(response);

                            const workload =
                                response.body.data?.workload;

                            assertWorkloadReconciliation(
                                workload
                            );

                            return workload;
                        }


                        async function patchAssignment(
                            assignedTo,
                            expectedAssignedTo
                        ) {
                            return request(server)
                                .patch(
                                    `${rootA}/${mutableId}/assignment`
                                )
                                .set(
                                    "Cookie",
                                    ownerCookie
                                )
                                .send({
                                    assignedTo,
                                    expectedAssignedTo,
                                });
                        }


                        function expectedA({
                            totals =
                                counts(5, 2, 1),

                            unassigned =
                                counts(2),

                            eligibleAssigned =
                                counts(2, 2, 1),

                            agentAWorkload =
                                counts(2, 1),

                            agentBWorkload =
                                counts(0, 1, 1),
                        } = {}) {
                            return {
                                totals,
                                unassigned,
                                eligibleAssigned,

                                unavailableAssigned:
                                    counts(1),

                                members: [
                                    memberExpected(
                                        ownerA,
                                        roles.OWNER
                                    ),

                                    memberExpected(
                                        adminA,
                                        roles.ADMIN
                                    ),

                                    memberExpected(
                                        agentA,
                                        roles.AGENT,
                                        agentAWorkload
                                    ),

                                    memberExpected(
                                        agentB,
                                        roles.AGENT,
                                        agentBWorkload
                                    ),

                                    memberExpected(
                                        agentC,
                                        roles.AGENT
                                    ),
                                ],
                            };
                        }


                        async function assertA(
                            expected = expectedA()
                        ) {
                            const workload =
                                await readWorkload(
                                    rootA,
                                    ownerCookie
                                );

                            assertWorkload(
                                workload,
                                expected
                            );

                            return workload;
                        }


                        // TEST A-D, P:
                        // Initial exact workload counts,
                        // inactive status exclusion,
                        // zero-workload members,
                        // unavailable assignees,
                        // and reconciliation.

                        assert.equal(
                            await Ticket.countDocuments({
                                workspace:
                                    workspaceA._id,
                            }),
                            10
                        );

                        const initial =
                            await assertA();

                        assert.ok(
                            !initial.members.some(
                                (member) =>
                                    member.userId ===
                                        agentD._id.toString()
                            )
                        );

                        console.log(
                            "[PASS] A-D, P: Initial workload, active statuses, zero members, unavailable assignees, reconciliation"
                        );


                        // Workspace B positive control

                        const foreignExpected = {
                            totals:
                                counts(2),

                            unassigned:
                                counts(1),

                            eligibleAssigned:
                                counts(1),

                            unavailableAssigned:
                                counts(),

                            members: [
                                memberExpected(
                                    ownerB,
                                    roles.OWNER,
                                    counts(1)
                                ),
                            ],
                        };

                        assertWorkload(
                            await readWorkload(
                                rootB,
                                foreignCookie
                            ),

                            foreignExpected
                        );


                        // TEST O:
                        // Role-based authorization

                        assertWorkload(
                            await readWorkload(
                                rootA,
                                adminCookie
                            ),
                            expectedA()
                        );

                        assertWorkload(
                            await readWorkload(
                                rootA,
                                agentCookie
                            ),
                            expectedA()
                        );

                        if (restrictedCookie) {
                            assertErrorResponse(
                                await request(server)
                                    .get(
                                        `${rootA}/workload`
                                    )
                                    .set(
                                        "Cookie",
                                        restrictedCookie
                                    ),
                                403
                            );

                            console.log(
                                "[PASS] O: Eligible roles allowed; non-eligible role rejected"
                            );
                        } else {
                            console.log(
                                "[PASS] O: Owner, admin and agent allowed; no additional role is defined to test"
                            );
                        }


                        // TEST E:
                        // Valid assignment

                        assertSuccess(
                            await patchAssignment(
                                agentAId,
                                null
                            )
                        );

                        await assertA(
                            expectedA({
                                unassigned:
                                    counts(1),

                                eligibleAssigned:
                                    counts(3, 2, 1),

                                agentAWorkload:
                                    counts(3, 1),
                            })
                        );

                        console.log(
                            "[PASS] E: Assignment increases eligible workload"
                        );


                        // TEST F:
                        // Valid reassignment

                        assertSuccess(
                            await patchAssignment(
                                agentBId,
                                agentAId
                            )
                        );

                        const afterReassign =
                            await assertA(
                                expectedA({
                                    unassigned:
                                        counts(1),

                                    eligibleAssigned:
                                        counts(3, 2, 1),

                                    agentBWorkload:
                                        counts(1, 1, 1),
                                })
                            );

                        console.log(
                            "[PASS] F: Reassignment transfers workload"
                        );


                        // TEST J:
                        // Stale assignment protection

                        const stale =
                            await patchAssignment(
                                agentAId,
                                agentAId
                            );

                        assertErrorResponse(
                            stale,
                            409
                        );

                        assert.equal(
                            stale.body.code,
                            "TICKET_ASSIGNMENT_CONFLICT"
                        );

                        assert.deepEqual(
                            await readWorkload(
                                rootA,
                                ownerCookie
                            ),

                            afterReassign
                        );

                        const stored =
                            await Ticket.findById(
                                mutableId
                            ).lean();

                        assert.equal(
                            stored.assignedTo.toString(),
                            agentBId
                        );

                        console.log(
                            "[PASS] J: Stale assignment rejected, workload unchanged"
                        );


                        // TEST G:
                        // Valid unassignment

                        assertSuccess(
                            await patchAssignment(
                                null,
                                agentBId
                            )
                        );

                        await assertA();

                        console.log(
                            "[PASS] G: Unassignment restores initial counts"
                        );


                        // TEST H:
                        // Claim ticket

                        assertSuccess(
                            await request(server)
                                .patch(
                                    `${rootA}/${mutableId}/claim`
                                )
                                .set(
                                    "Cookie",
                                    agentCookie
                                )
                        );

                        await assertA(
                            expectedA({
                                unassigned:
                                    counts(1),

                                eligibleAssigned:
                                    counts(3, 2, 1),

                                agentBWorkload:
                                    counts(1, 1, 1),
                            })
                        );

                        console.log(
                            "[PASS] H: Claim increases claimant workload"
                        );


                        // TEST I:
                        // Resolve ticket

                        assertSuccess(
                            await request(server)
                                .patch(
                                    `${rootA}/${mutableId}/status`
                                )
                                .set(
                                    "Cookie",
                                    ownerCookie
                                )
                                .send({
                                    status:
                                        statuses.RESOLVED,

                                    resolutionSummary:
                                        "Workload integration test resolved.",
                                })
                        );

                        const afterResolution =
                            expectedA({
                                totals:
                                    counts(4, 2, 1),

                                unassigned:
                                    counts(1),
                            });

                        await assertA(
                            afterResolution
                        );


                        // Close the resolved ticket

                        assertSuccess(
                            await request(server)
                                .patch(
                                    `${rootA}/${mutableId}/status`
                                )
                                .set(
                                    "Cookie",
                                    ownerCookie
                                )
                                .send({
                                    status:
                                        statuses.CLOSED,
                                })
                        );

                        await assertA(
                            afterResolution
                        );

                        console.log(
                            "[PASS] I: Resolution reduces active workload; closure does not reduce it again"
                        );


                        // TEST K:
                        // Empty workspace

                        assertWorkload(
                            await readWorkload(
                                rootEmpty,
                                foreignCookie
                            ),
                            {
                                totals:
                                    counts(),

                                unassigned:
                                    counts(),

                                eligibleAssigned:
                                    counts(),

                                unavailableAssigned:
                                    counts(),

                                members: [
                                    memberExpected(
                                        ownerB,
                                        roles.OWNER
                                    ),
                                ],
                            }
                        );

                        console.log(
                            "[PASS] K: Empty workspace has stable zero counters"
                        );


                        // TEST L:
                        // Cross-tenant access isolation

                        assertErrorResponse(
                            await request(server)
                                .get(
                                    `${rootB}/workload`
                                )
                                .set(
                                    "Cookie",
                                    ownerCookie
                                ),
                            403
                        );

                        assertErrorResponse(
                            await request(server)
                                .get(
                                    `${rootA}/workload`
                                )
                                .set(
                                    "Cookie",
                                    foreignCookie
                                ),
                            403
                        );

                        // Workspace B data must remain
                        // unchanged by Workspace A mutations.

                        assertWorkload(
                            await readWorkload(
                                rootB,
                                foreignCookie
                            ),

                            foreignExpected
                        );

                        console.log(
                            "[PASS] L: Cross-tenant read access and data isolation"
                        );


                        // TEST M:
                        // Unauthenticated access

                        assertErrorResponse(
                            await request(server)
                                .get(
                                    `${rootA}/workload`
                                ),
                            401
                        );

                        console.log(
                            "[PASS] M: Unauthenticated access rejected"
                        );


                        // TEST N:
                        // Inactive membership access

                        assertErrorResponse(
                            await request(server)
                                .get(
                                    `${rootA}/workload`
                                )
                                .set(
                                    "Cookie",
                                    inactiveCookie
                                ),
                            403
                        );

                        console.log(
                            "[PASS] N: Inactive membership access rejected"
                        );


                        // TEST D EXTENSION:
                        // Removed workspace member

                        const removal =
                            await Membership.deleteOne({
                                tenantId:
                                    workspaceA._id,

                                userId:
                                    agentD._id,
                            });

                        assert.equal(
                            removal.deletedCount,
                            1
                        );

                        await assertA(
                            afterResolution
                        );

                        const historicalTicket =
                            await Ticket.findById(
                                ticketsA[7]._id
                            ).lean();

                        assert.equal(
                            historicalTicket
                                .assignedTo
                                .toString(),

                            agentD._id.toString()
                        );

                        assertErrorResponse(
                            await request(server)
                                .get(
                                    `${rootA}/workload`
                                )
                                .set(
                                    "Cookie",
                                    inactiveCookie
                                ),
                            403
                        );

                        console.log(
                            "[PASS] D extension: Removed member excluded; historical assignment preserved"
                        );


                    } finally {
                        await new Promise(
                            (resolve) => {
                                ioServer.close(resolve);
                            }
                        );
                    }
                }
            );
        } finally {
            if (previousSecret === undefined) {
                delete process.env.JWT_SECRET;
            } else {
                process.env.JWT_SECRET =
                    previousSecret;
            }
        }
    }
);