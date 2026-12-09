import {
    useEffect,
    useRef,
    useState,
} from "react";

import {
    socket,
} from "../socket/socket.js";

import {
    getWorkspaceTicketsRequest,
    getTicketQueueSummaryRequest,
    claimTicketRequest,
} from "../api/ticketApi.js";

import {
    useWorkspacePresence,
} from "../context/WorkspacePresenceContext.js";

import TicketDetailsDrawer from "./TicketDetailsDrawer.jsx";
import useDebouncedValue from "../hooks/useDebouncedValue.js";
import CreateTicketForm from "./CreateTicketForm.jsx";

import "./TicketInboxPreview.css";

function formatLabel(value) {
    if (!value) {
        return "Unknown";
    }

    return String(value)
        .replaceAll("_", " ")
        .replace(/\b\w/g, (character) =>
            character.toUpperCase()
        );
}

function formatDate(value) {
    if (!value) {
        return "Date unavailable";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Date unavailable";
    }

    return new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
    }).format(date);
}

function getAssigneeId(assignedTo) {
    if (!assignedTo) {
        return null;
    }

    if (typeof assignedTo === "string") {
        return assignedTo;
    }

    return String(
        assignedTo.id ?? assignedTo._id ?? ""
    ) || null;
}

function getTicketAge(
    createdAt,
    now
) {
    if (!createdAt) {
        return {
            label: "Age unavailable",
            level: "unknown"
        };
    }

    const createdTime =
        new Date(createdAt).getTime();

    if (
        Number.isNaN(createdTime)
    ) {
        return {
            label: "Age unavailable",
            level: "unknown"
        };
    }

    const ageMs =
        Math.max(
            0,
            now - createdTime
        );

    const minutes =
        Math.floor(
            ageMs / (1000 * 60)
        );

    const hours =
        Math.floor(
            ageMs /
            (1000 * 60 * 60)
        );

    const days =
        Math.floor(
            ageMs /
            (1000 * 60 * 60 * 24)
        );

    let label;

    if (minutes < 60) {
        label =
            `${Math.max(minutes, 1)} min`;
    } else if (hours < 24) {
        label =
            `${hours} ${hours === 1
                ? "hour"
                : "hours"}`;
    } else {
        label =
            `${days} ${days === 1
                ? "day"
                : "days"}`;
    }

    let level = "fresh"

    if (hours >= 72) {
        level = "old";
    } else if (hours >= 24) {
        level = "aging"
    }

    return {
        label,
        level,
    };
}

function getTicketStaleness(
    ticket,
    now
) {
    if (
        ticket.status === "resolved" ||
        ticket.status === "closed"
    ) {
        return null;
    }

    const activityValue =
        ticket.lastActivityAt ??
        ticket.updatedAt ??
        ticket.createdAt;

    if (!activityValue) {
        return null;
    }

    const activityTime =
        new Date(
            activityValue
        ).getTime();

    if (
        Number.isNaN(activityTime)
    ) {
        return null;
    }

    const elapsedMs =
        Math.max(
            0,
            now - activityTime
        );

    const hours =
        Math.floor(
            elapsedMs /
            (1000 * 60 * 60)
        );

    if (hours < 24) {
        return {
            level: "fresh",
            label: null,
        };
    }

    const days =
        Math.floor(
            hours / 24
        );

    if (hours >= 72) {
        return {
            level: "very-stale",
            label:
                `${days} ${days === 1
                    ? "day"
                    : "days"}`,
        };
    }

    return {
        level: "stale",
        label:
            `${days} ${days === 1
                ? "day"
                : "days"}`,
    };
}

function isAwaitingFirstResponse(
    ticket
) {
    if (!ticket) {
        return false;
    }

    const isActive =
        ticket.status !== "resolved" &&
        ticket.status !== "closed";

    return (
        isActive &&
        !ticket.firstResponseAt
    );
}

const CLAIMABLE_TICKET_STATUSES = new Set([
    "open",
    "in_progress",
    "waiting_on_customer",
]);

function canClaimTicket(ticket) {
    if (!ticket) {
        return false;
    }

    return (
        ticket.assignedTo === null &&
        CLAIMABLE_TICKET_STATUSES.has(ticket.status)
    );
}

export default function TicketInboxPreview({
    workspaceSlug,
}) {
    const {
        members,
        directoryLoading,
    } = useWorkspacePresence();

    const [ticketState, setTicketState] = useState({
        requestKey: null,
        tickets: [],
        pagination: null,
        error: null,
    });

    const [
        selectedTicketId,
        setSelectedTicketId,
    ] = useState(null);

    const [queueFilters, setQueueFilters] =
        useState({
            search: "",
            status: "all",
            priority: "all",
            sort: "updated_desc",
        });

    const debouncedSearch = useDebouncedValue(
        queueFilters.search,
        400
    );

    const [queueView, setQueueView] =
        useState("active");

    const [page, setPage] = useState(1);

    const [refreshVersion, setRefreshVersion] = useState(0);
    const [claimingTicketId, setClaimingTicketId] = useState(null);
    const [claimNotice, setClaimNotice] = useState(null);
    const claimInFlightRef = useRef(false);

    const [queueSummaryState, setQueueSummaryState] = useState({
        workspaceSlug: null,
        summary: null,
        error: null,
    });

    const [isCreateTicketOpen, setIsCreateTicketOpen] =
        useState(false);

    const [createNotice, setCreateNotice] =
        useState("");

    function changeQueueView(nextView) {
        setQueueView(nextView);
        setPage(1);
    }

    const [now, setNow] = useState(() => Date.now());

    const requestKey = JSON.stringify({
        workspaceSlug,
        view: queueView,
        page,
        search: debouncedSearch,
        status: queueFilters.status,
        priority: queueFilters.priority,
        sort: queueFilters.sort,
        refreshVersion,
    });

    function openTicket(ticketId) {
        setSelectedTicketId(ticketId);
    }

    function closeTicket() {
        setSelectedTicketId(null);
    }

    async function handleClaimTicket(ticket) {
        const ticketId = String(
            ticket?.id ?? ticket?._id ?? ""
        );

        if (
            !workspaceSlug ||
            !ticketId ||
            !canClaimTicket(ticket) ||
            claimInFlightRef.current
        ) {
            return;
        }

        const reference =
            ticket.reference ??
            `#${ticket.ticketNumber}`;

        claimInFlightRef.current = true;

        setClaimingTicketId(ticketId);
        setClaimNotice(null);

        try {
            console.log("[CLAIM REQUEST STARTED]", {
                workspaceSlug,
                ticketId,
            });


            const response = await claimTicketRequest(
                workspaceSlug,
                ticketId
            );

            console.log("[CLAIM API RESPONSE]", response);

            if (
                response?.success !== true ||
                !response?.data?.ticket
            ) {
                throw new Error(
                    "Unable to confirm the claim response"
                );
            }

            setClaimNotice({
                type: "success",
                message:
                    `${reference} has been claimed successfully.`,
            });
        } catch (error) {
            console.error("[CLAIM API ERROR]", error);
            if (error?.status === 409) {
                setClaimNotice({
                    type: "warning",
                    message:
                        `${reference}: ` +
                        (
                            error.message ||
                            "This ticket is no longer available to claims"
                        ),
                });
            } else {
                setClaimNotice({
                    type: "error",
                    message:
                        `${reference}: ` +
                        (
                            error?.message ||
                            "Unable to confirm the ticket claim."
                        ) +
                        " Check the refreshed queue before retrying.",
                });
            }
        } finally {
            // Reload authoritative ticket and queue data.
            setPage(1);

            setRefreshVersion(
                (previous) => previous + 1
            );

            claimInFlightRef.current = false;
            setClaimingTicketId(null);
        }
    }

    function handleTicketCreated(ticket) {
        setIsCreateTicketOpen(false);

        setCreateNotice(
            `${ticket?.reference ?? "Ticket"} created successfully.`
        );

        // Return to the active queue.
        setQueueView("active");

        // Clear filters so the new ticket is visible.
        setQueueFilters({
            search: "",
            status: "all",
            priority: "all",
            sort: "created_desc",
        });

        setPage(1);

        // Refresh both tickets and queue summary.
        setRefreshVersion((previous) => previous + 1);
    }

    useEffect(() => {
        // Load tickets through HTTP
        if (!workspaceSlug) {
            return;
        }

        const controller = new AbortController();
        let cancelled = false;

        async function loadTickets() {
            try {
                const result = await getWorkspaceTicketsRequest(
                    workspaceSlug,
                    {
                        signal: controller.signal,
                        view: queueView,
                        page,
                        limit: 25,
                        search: debouncedSearch,
                        status: queueFilters.status,
                        priority: queueFilters.priority,
                        sort: queueFilters.sort,
                    }
                );

                const tickets = result?.data?.tickets;
                const pagination = result?.data?.pagination;

                if (!Array.isArray(tickets) ||
                    !pagination) {
                    throw new Error(
                        "Unexpected ticket queue response"
                    );
                }

                if (!cancelled) {
                    setTicketState({
                        requestKey,
                        tickets,
                        pagination,
                        error: null,
                    });
                }
            } catch (error) {
                if (
                    cancelled ||
                    error.name === "AbortError"
                ) {
                    return;
                }

                setTicketState({
                    requestKey,
                    tickets: [],
                    pagination: null,
                    error: error.message,
                });
            }
        }

        loadTickets();

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [
        workspaceSlug,
        queueView,
        page,
        debouncedSearch,
        queueFilters.status,
        queueFilters.priority,
        queueFilters.sort,
        refreshVersion,
        requestKey,
    ]);

    useEffect(() => {
        if (!workspaceSlug) {
            return;
        }

        const controller = new AbortController();
        let cancelled = false;

        async function loadQueueSummary() {
            try {
                const result = await getTicketQueueSummaryRequest(
                    workspaceSlug,
                    {
                        signal: controller.signal,
                    }
                );

                const summary = result?.data?.summary;

                const views = [
                    "active",
                    "awaiting_response",
                    "stale",
                    "all",
                    "mine",
                    "unassigned",
                ];

                if (
                    !summary ||
                    !views.every(
                        (view) =>
                            Number.isSafeInteger(summary[view]) &&
                            summary[view] >= 0
                    )
                ) {
                    throw new Error(
                        "Unexpected queue summary response"
                    );
                }

                if (!cancelled) {
                    setQueueSummaryState({
                        workspaceSlug,
                        summary,
                        error: null,
                    });
                }
            } catch (error) {
                if (
                    cancelled ||
                    error.name === "AbortError"
                ) {
                    return;
                }

                setQueueSummaryState({
                    workspaceSlug,
                    summary: null,
                    error: error.message,
                });
            }
        }

        loadQueueSummary();

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [workspaceSlug, refreshVersion]);

    useEffect(() => {
        if (!workspaceSlug) {
            return;
        }

        let refreshTimeout = null;
        let hasConnected = socket.connected;

        function scheduleQueueRefresh() {
            if (refreshTimeout !== null) {
                clearTimeout(refreshTimeout);
            }

            refreshTimeout = setTimeout(() => {
                refreshTimeout = null;

                setRefreshVersion(
                    (previous) => previous + 1
                );
            }, 250);
        }

        function handleSocketDisconnect() {
            hasConnected = false;
        }

        function handleSocketConnect() {
            // Revalidate only after a connection interruption.
            if (!hasConnected) {
                scheduleQueueRefresh();
            }

            hasConnected = true;
        }

        const events = [
            "ticket:created",
            "ticket:updated",
            "ticket:message:created",
            "ticket:activity:changed",
        ];

        events.forEach((event) => {
            socket.on(event, scheduleQueueRefresh);
        });

        socket.on("disconnect", handleSocketDisconnect);
        socket.on("connect", handleSocketConnect);

        return () => {
            if (refreshTimeout !== null) {
                clearTimeout(refreshTimeout);
            }

            events.forEach((event) => {
                socket.off(event, scheduleQueueRefresh);
            });

            socket.off("disconnect", handleSocketDisconnect);
            socket.off("connect", handleSocketConnect);
        };
    }, [workspaceSlug]);

    useEffect(() => {
        const intervalId =
            window.setInterval(() => {
                setNow(Date.now());
            }, 60_000);

        return () => {
            window.clearInterval(
                intervalId
            );
        };
    }, []);

    const isLoading =
        ticketState.requestKey !== requestKey;

    const tickets = isLoading
        ? []
        : ticketState.tickets;

    const pagination = isLoading
        ? null
        : ticketState.pagination;

    function getQueueCount(view) {
        if (queueSummaryState.workspaceSlug !== workspaceSlug) {
            return "—";
        }

        return queueSummaryState.summary?.[view] ?? "—";
    }

    const error = isLoading
        ? null
        : ticketState.error;

    const memberMap = new Map(
        members.map((member) => [
            String(member.user.id),
            member,
        ])
    );

    return (
        <section className="dashboard-panel ticket-inbox">
            <header className="ticket-inbox-header">
                <div>
                    <p className="eyebrow">
                        Support Operations
                    </p>

                    <h2>Ticket Inbox</h2>

                    <p className="ticket-inbox-description">
                        Tickets belonging to the current workspace.
                    </p>
                    {queueSummaryState.workspaceSlug === workspaceSlug &&
                        queueSummaryState.error && (
                            <p role="alert" className="ticket-inbox-summary-error">
                                Unable to load queue counts: {queueSummaryState.error}
                            </p>
                        )
                    }
                </div>

                {!isLoading && !error && (
                    <span className="ticket-count">
                        {tickets.length} of {pagination?.totalTickets ?? 0} displayed
                    </span>
                )}
            </header>

            {claimNotice && (
                <div
                    className="ticket-claim-notice"
                    data-type={claimNotice.type}
                    role={
                        claimNotice.type === "success"
                            ? "status"
                            : "alert"
                    }
                >
                    <span>{claimNotice.message}</span>

                    <button
                        type="button"
                        className="ticket-claim-notice-dismiss"
                        aria-label="Dismiss claim notification"
                        onClick={() => setClaimNotice(null)}
                    >
                        &times;
                    </button>
                </div>
            )}

            <div className="ticket-inbox-create-actions">
                <button
                    type="button"
                    className="button"
                    onClick={() => {
                        setCreateNotice("");
                        setIsCreateTicketOpen(true);
                    }}
                    disabled={isCreateTicketOpen}
                >
                    + New Ticket
                </button>
            </div>

            {createNotice && (
                <p role="status" className="ticket-create-success">
                    {createNotice}
                </p>
            )}

            {isCreateTicketOpen && (
                <CreateTicketForm
                    workspaceSlug={workspaceSlug}
                    onCreated={handleTicketCreated}
                    onCancel={() => setIsCreateTicketOpen(false)}
                />
            )}

            <div className="ticket-queue-views">
                <button
                    type="button"
                    className={
                        queueView === "active"
                            ? "ticket-queue-view active"
                            : "ticket-queue-view"
                    }
                    onClick={() => changeQueueView("active")}
                >
                    <span>Active</span>
                    <span className="ticket-queue-count">
                        {getQueueCount("active")}
                    </span>
                </button>

                <button
                    type="button"
                    className={
                        queueView ===
                            "awaiting_response"
                            ? "ticket-queue-view active"
                            : "ticket-queue-view"
                    }
                    onClick={() => changeQueueView("awaiting_response")}
                >
                    <span>
                        Waiting on Customer
                    </span>

                    <span className="ticket-queue-count">
                        {getQueueCount("awaiting_response")}
                    </span>
                </button>

                <button type="button"
                    className={
                        queueView === "stale"
                            ? "ticket-queue-view active"
                            : "ticket-queue-view"
                    }
                    onClick={() => changeQueueView("stale")}>
                    <span>Stale</span>

                    <span className="ticket-queue-count">
                        {getQueueCount("stale")}
                    </span>
                </button>

                <button
                    type="button"
                    className={
                        queueView === "all"
                            ? "ticket-queue-view active"
                            : "ticket-queue-view"
                    }
                    onClick={() => changeQueueView("all")}
                >
                    <span>All Tickets</span>

                    <span className="ticket-queue-count">
                        {getQueueCount("all")}
                    </span>
                </button>

                <button
                    type="button"
                    className={
                        queueView === "mine"
                            ? "ticket-queue-view active"
                            : "ticket-queue-view"
                    }
                    onClick={() => {
                        setQueueView("mine")
                        setPage(1)
                    }}
                >

                    <span>My Tickets</span>

                    <span className="ticket-queue-count">
                        {getQueueCount("mine")}
                    </span>
                </button>

                <button
                    type="button"
                    className={
                        queueView === "unassigned"
                            ? "ticket-queue-view active"
                            : "ticket-queue-view"
                    }
                    onClick={() => changeQueueView("unassigned")}
                >
                    <span>Unassigned</span>
                    <span className="ticket-queue-count">
                        {getQueueCount("unassigned")}
                    </span>
                </button>
            </div>

            <div className="ticket-inbox-controls">
                <input
                    type="search"
                    placeholder="Search tickets..."
                    value={queueFilters.search}
                    onChange={(event) => {
                        setQueueFilters(
                            (previous) => ({
                                ...previous,
                                search:
                                    event.target.value,
                            })

                        );
                        setPage(1);
                    }}
                />

                <select
                    value={queueFilters.status}
                    onChange={(event) => {
                        setQueueFilters(
                            (previous) => ({
                                ...previous,
                                status:
                                    event.target.value,
                            })
                        );

                        setPage(1);
                    }}
                >
                    <option value="all">
                        All statuses
                    </option>

                    <option value="open">
                        Open
                    </option>

                    <option value="in_progress">
                        In Progress
                    </option>

                    <option value="waiting_on_customer">
                        Waiting on Customer
                    </option>

                    <option value="resolved">
                        Resolved
                    </option>

                    <option value="closed">
                        Closed
                    </option>
                </select>

                <select
                    value={queueFilters.priority}
                    onChange={(event) => {
                        setQueueFilters(
                            (previous) => ({
                                ...previous,
                                priority:
                                    event.target.value,
                            })
                        );

                        setPage(1);
                    }}
                >
                    <option value="all">
                        All priorities
                    </option>

                    <option value="low">
                        Low
                    </option>

                    <option value="normal">
                        Normal
                    </option>

                    <option value="high">
                        High
                    </option>

                    <option value="urgent">
                        Urgent
                    </option>
                </select>

                <select
                    value={queueFilters.sort}
                    onChange={(event) => {
                        setQueueFilters(
                            (previous) => ({
                                ...previous,
                                sort:
                                    event.target.value,
                            })
                        );

                        setPage(1);
                    }}
                >
                    <option value="updated_desc">
                        Recently updated
                    </option>

                    <option value="updated_asc">
                        Oldest updated
                    </option>

                    <option value="priority_desc">
                        Priority - Urgent first
                    </option>

                    <option value="priority_asc">
                        Priority - Low first
                    </option>

                    <option value="created_asc">
                        Oldest tickets first
                    </option>

                    <option value="created_desc">
                        Newest tickets first
                    </option>
                </select>

                <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                        setQueueFilters({
                            search: "",
                            status: "all",
                            priority: "all",
                            sort: "updated_desc",
                        });

                        setPage(1);
                    }}
                >
                    Clear filters
                </button>
            </div>

            {isLoading ? (
                <p>Loading tickets...</p>
            ) : error ? (
                <p role="alert">
                    Unable to load tickets: {error}
                </p>
            ) : tickets.length === 0 ? (
                <div className="ticket-empty-state">
                    <h3>No tickets found</h3>
                </div>
            ) : (
                <ul className="ticket-list">
                    {tickets.map((ticket) => {
                        const ticketId =
                            String(ticket.id ?? ticket._id);

                        const isSelected =
                            selectedTicketId === ticketId;

                        const assignedId =
                            getAssigneeId(ticket.assignedTo);

                        const isClaimable = canClaimTicket(ticket);

                        const isClaiming = claimingTicketId === ticketId;

                        const assignee = assignedId
                            ? memberMap.get(assignedId)
                            : null;

                        const reference =
                            ticket.reference ??
                            `#${ticket.ticketNumber}`;

                        const ticketAge =
                            getTicketAge(
                                ticket.createdAt,
                                now
                            );

                        const ticketStaleness =
                            getTicketStaleness(
                                ticket,
                                now
                            );

                        const awaitingFirstResponse =
                            isAwaitingFirstResponse(
                                ticket
                            );

                        return (
                            <li className="ticket-item"
                                data-priority={ticket.priority}
                                key={ticket.id ?? ticket._id}
                            >

                                <div className="ticket-item-top">
                                    <span className="ticket-reference">
                                        {reference}
                                    </span>

                                    <span
                                        className="ticket-status"
                                        data-status={ticket.status}
                                    >
                                        {formatLabel(ticket.status)}
                                    </span>
                                </div>

                                <h3 className="ticket-subject">
                                    {ticket.subject}
                                </h3>

                                <div className="ticket-customer">
                                    <span className="ticket-customer__label">
                                        Customer:
                                    </span>

                                    {ticket.customerSummary ? (
                                        <span>
                                            <strong>
                                                {ticket.customerSummary.name}
                                            </strong>

                                            {ticket.customerSummary.email && (
                                                <span className="ticket-customer__email">
                                                    {" · "}
                                                    {ticket.customerSummary.email}
                                                </span>
                                            )}
                                        </span>
                                    ) : (
                                        <span>Customer unavailable</span>
                                    )}
                                </div>

                                <div className="ticket-item-meta">
                                    <span
                                        className="ticket-priority"
                                        data-priority={ticket.priority}
                                    >
                                        {ticket.priority === "urgent" && (
                                            <span
                                                className="ticket-priority-alert"
                                                aria-hidden="true">
                                                !
                                            </span>
                                        )}
                                        Priority: {" "}
                                        {formatLabel(ticket.priority)}
                                    </span>

                                    <span>
                                        Updated:{" "}
                                        {formatDate(ticket.updatedAt)}
                                    </span>

                                    <span className="ticket-age"
                                        data-age-level={
                                            ticketAge.level
                                        }
                                    >
                                        Age: {ticketAge.label}
                                    </span>

                                    {ticketStaleness?.label && (
                                        <span
                                            className="ticket-stale"
                                            data-stale-level={
                                                ticketStaleness.level
                                            }
                                        >
                                            No activity:{" "}
                                            {ticketStaleness.label}
                                        </span>
                                    )}

                                    {awaitingFirstResponse && (
                                        <span
                                            className=
                                            "ticket-first-response"
                                        >
                                            Awaiting first response
                                        </span>
                                    )}
                                </div>

                                <div className="ticket-assignment">
                                    <span className="ticket-assignment-label">
                                        Assigned to
                                    </span>

                                    <strong>
                                        {!assignedId
                                            ? "Unassigned"
                                            : assignee
                                                ? assignee.user.name
                                                : directoryLoading
                                                    ? "Loading agent..."
                                                    : "Assigned member unavailable"
                                        }
                                    </strong>

                                    {assignee && (
                                        <span
                                            className={
                                                assignee.isOnline
                                                    ? "ticket-agent-online"
                                                    : "ticket-agent-offline"
                                            }
                                        >
                                            {assignee.isOnline
                                                ? "Online"
                                                : "Offline"
                                            }
                                        </span>
                                    )}
                                </div>


                                <div className="ticket-item-actions">
                                    <button
                                        type="button"
                                        className="button button-secondary ticket-view-button"
                                        onClick={() => openTicket(ticketId)}
                                        disabled={isSelected}
                                    >
                                        {isSelected ? "Details open" : "View details"}
                                    </button>

                                    {isClaimable && (
                                        <button
                                            type="button"
                                            className="button ticket-claim-button"
                                            disabled={claimingTicketId !== null}
                                            aria-busy={isClaiming}
                                            onClick={() => handleClaimTicket(ticket)}
                                        >
                                            {isClaiming
                                                ? "Claiming..."
                                                : "Claim Ticket"
                                            }
                                        </button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            {!isLoading && !error && pagination && (
                <footer className="ticket-queue-pagination">
                    <p>
                        Total matching tickets:{" "}
                        {pagination.totalTickets}
                    </p>

                    <div className="ticket-pagination-controls">
                        <button
                            type="button"
                            className="button button-secondary"
                            disabled={!pagination.hasPreviousPage}
                            onClick={() => {
                                setPage((current) =>
                                    Math.max(1, current - 1)
                                );
                            }}
                        >
                            Previous
                        </button>

                        <span>
                            Page {pagination.page} of {" "}
                            {Math.max(1, pagination.totalPages)}
                        </span>

                        <button
                            type="button"
                            className="button button-secondary"
                            disabled={!pagination.hasNextPage}
                            onClick={() => {
                                setPage((current) => current + 1);
                            }}
                        >
                            Next
                        </button>
                    </div>
                </footer>
            )}
            {selectedTicketId && (
                <TicketDetailsDrawer
                    key={`${workspaceSlug}:${selectedTicketId}`}
                    workspaceSlug={workspaceSlug}
                    ticketId={selectedTicketId}
                    realtimeTicket={null}
                    onClose={closeTicket}
                />
            )}
        </section>
    );
}
