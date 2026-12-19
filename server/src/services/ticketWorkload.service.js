import mongoose from "mongoose";
import Ticket from "../models/Ticket.js";
import Membership from "../models/Membership.js";
import AppError from "../utils/AppError.js";

import {
    TICKET_STATUSES,
} from "../constants/ticket.constants.js";

import {
    MEMBERSHIP_ROLES,
    MEMBERSHIP_STATUSES,
} from "../constants/membership.constants.js";

const ACTIVE_WORKLOAD_STATUSES = [
    TICKET_STATUSES.OPEN,
    TICKET_STATUSES.IN_PROGRESS,
    TICKET_STATUSES.WAITING_ON_CUSTOMER,
];

const WORKLOAD_MEMBERSHIP_ROLES = [
    MEMBERSHIP_ROLES.OWNER,
    MEMBERSHIP_ROLES.ADMIN,
    MEMBERSHIP_ROLES.AGENT,
];

function normalizeWorkspaceId(workspaceId) {
    if (
        workspaceId instanceof
        mongoose.Types.ObjectId
    ) {
        return workspaceId;
    }

    if (
        typeof workspaceId !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(
            workspaceId.trim()
        )
    ) {
        throw new AppError(
            "Workspace ID must be a valid identifier",
            400
        );
    }

    return new mongoose.Types.ObjectId(
        workspaceId.trim()
    );
}

function createEmptyWorkload() {
    return {
        active: 0,
        open: 0,
        inProgress: 0,
        waitingOnCustomer: 0,
    };
}

export async function getTicketWorkload({
    workspaceId,
}) {
    const normalizedWorkspaceId =
        normalizedWorkspaceId(workspaceId);

    const results = await Ticket.aggregate([
        {
            // MonogoDB filters records belonging to the specified workspace and excludes inactive ticket statuses.
            $match: {
                workspace: normalizedWorkspaceId,
                status: {
                    $in: ACTIVE_WORKLOAD_STATUSES,
                },
            },
        },

        {
            $group: {
                _id: {
                    $ifNull: [
                        "$assignedTo",
                        null,
                    ],
                },

                active: {
                    $sum: 1,
                },

                open: {
                    $sum: {
                        $cond: [
                            {
                                $eq: [
                                    "$status",
                                    TICKET_STATUSES.OPEN,
                                ],
                            },
                            1,
                            0,
                        ],
                    },
                },

                inProgress: {
                    $sum: {
                        $cond: [
                            {
                                $eq: [
                                    "$status",
                                    TICKET_STATUSES.IN_PROGRESS,
                                ]
                            },
                            1,
                            0,
                        ],
                    },
                },

                waitingOnCustomer: {
                    $sum: {
                        $cond: [
                            {
                                $eq: [
                                    "$status",
                                    TICKET_STATUSES.WAITING_ON_CUSTOMER,
                                ],
                            },
                            1,
                            0,
                        ],
                    },
                },
            },
        },
        {
            $sort: {
                active: -1,
                _id: 1,
            },
        },
    ]);

    const totals = createEmptyWorkload();
    const unassigned = createEmptyWorkload();
    const assignees = [];

    for (const result of results) {
        const workload = {
            active: result.active,
            open: result.open,
            inProgress: result.inProgress,
            waitingOnCustomer: result.waitingOnCustomer,
        };

        for (const key of Object.keys(totals)) {
            totals[key] += workload[key];
        }

        if (result._id === null) {
            Object.assign(
                unassigned,
                workload
            );

            continue;
        }

        assignees.push({
            userId: result._id.toString(),
            ...workload,
        });
    }

    return {
        totals,
        unassigned,
        assignees,
    };
}

export async function getWorkspaceTicketWorkload({
    workspaceId,
}) {
    const normalizedWorkspaceId = normalizeWorkspaceId(workspaceId);

    const [
        workload,
        memberships,
    ] = await Promise.all([
        getTicketWorkload({
            workspaceId: normalizedWorkspaceId,
        }),

        Membership.find({
            tenantId: normalizedWorkspaceId,
            status: MEMBERSHIP_STATUSES.ACTIVE,
            role: {
                $in: WORKLOAD_MEMBERSHIP_ROLES,
            },
        })
            .select("userId role")
            .lean(),
    ]);

    const workloadByUserId = new Map(
        workload.assignees.map(
            (entry) => [
                entry.userId,
                entry,
            ]
        )
    );

    const eligibleMembersByUserId = new Map();

    for (const membership of memberships) {
        eligibleMembersByUserId.set(
            membership.userId.toString(),
            membership
        );
    }

    const eligibleAssigned = createEmptyWorkload();
    const unavailableAssigned = createEmptyWorkload();
    const members = Array.from(
        eligibleMembersByUserId.entries()
    ).map(
        ([userId, membership]) => {
            const counts =
                workloadByUserId.get(userId) ??
                createEmptyWorkload();

            const member = {
                userId,
                role: membership.role,
                active: counts.active,
                open: counts.open,
                inProgress: counts.inProgress,
                waitingOnCustomer: counts.waitingOnCustomer,
            };

            for (
                const key of Object.keys(eligibleAssigned)
            ) {
                eligibleAssigned[key] += member[key];
            }

            return member;
        }
    );

    for (
        const assignment of workload.assignees
    ) {
        if (
            eligibleMembersByUserId.has(
                assignment.userId
            )
        ) {
            continue;
        }

        for (
            const key of Object.keys(unavailableAssigned)
        ) {
            unavailableAssigned[key] += assignment[key];
        }
    }

    members.sort((first, second) => {
        return (
            second.active - first.active ||
            first.userId.localeCompare(
                second.userId
            )
        );
    });

    return {
        totals: workload.totals,
        unassigned: workload.unassigned,
        eligibleAssigned,
        unavailableAssigned,
        members,
    };
}