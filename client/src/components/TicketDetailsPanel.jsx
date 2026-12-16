import { useEffect, useState, useRef, } from "react";
import { socket, } from "../socket/socket.js";

import {
    getTicketByIdRequest,
} from "../api/ticketApi.js";

import {
    useWorkspacePresence,
} from "../context/WorkspacePresenceContext.js";

import TicketMessageTimeline from "./TicketMessageTimeline.jsx";
import TicketActivityTimeline from "./TicketActivityTimeline.jsx";
import TicketStatusControl from "./TicketStatusControl.jsx";
import TicketAssignmentControl from "./TicketAssignmentControl.jsx";
import TicketLifecycleControl from "./TicketLifecycleControl.jsx";
import TicketPriorityControl from "./TicketPriorityControl.jsx";
import TicketMetadataEditor from "./TicketMetadataEditor.jsx";
import TicketDescriptionEditor from "./TicketDescriptionEditor.jsx";

import "./TicketDetailsPanel.css";

function formatLabel(value) {
    if (!value) return "Not specified";

    return String(value)
        .replaceAll("_", " ")
        .replace(/\b\w/g, (character) =>
            character.toUpperCase()
        );
}

function formatDate(value) {
    if (!value) return "Unavailable";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Unavailable";
    }

    return new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
        timeStyle: "short",
    }).format(date);
}

function getEntityId(value) {
    if (!value) return null;

    if (typeof value === "string") {
        return value;
    }

    return String(value.id ?? value._id ?? "") || null;
}

export default function TicketDetailsPanel({
    workspaceSlug,
    ticketId,
    onClose,
}) {
    const { members } = useWorkspacePresence();

    const [detailState, setDetailState] = useState({
        workspaceSlug: null,
        ticketId: null,
        ticket: null,
        error: null,
        isRefreshing: false,
        refreshError: null,
    });

    const [activeTab, setActiveTab] = useState("conversation");

    const refreshTicketRef = useRef(null);

    function requestTicketRefresh() {
        refreshTicketRef.current?.();
    }

    useEffect(() => {
        if (!workspaceSlug || !ticketId) {
            return;
        }

        let controller = null;
        let refreshTimeout = null;
        let cancelled = false;
        let requestVersion = 0;

        async function loadTicket() {
            refreshTimeout = null;

            if (cancelled) {
                return;
            }

            controller?.abort();

            const currentController =
                new AbortController();

            controller = currentController;

            const currentVersion =
                requestVersion;

            try {
                const result =
                    await getTicketByIdRequest(
                        workspaceSlug,
                        ticketId,
                        {
                            signal: currentController.signal,
                        }
                    );

                if (!result?.data?.ticket) {
                    throw new Error(
                        "Unexpected ticket details response"
                    );
                }

                if (
                    cancelled ||
                    currentController.signal.aborted ||
                    currentVersion !== requestVersion
                ) {
                    return;
                }

                setDetailState({
                    workspaceSlug,
                    ticketId,
                    ticket: result.data.ticket,
                    error: null,
                    isRefreshing: false,
                    refreshError: null,
                });
            } catch (error) {
                if (
                    cancelled ||
                    currentController.signal.aborted ||
                    currentVersion !== requestVersion
                ) {
                    return;
                }

                const message =
                    error.message ||
                    "Unable to refresh ticket details";

                const accessUnavailable = [
                    401,
                    403,
                    404,
                ].includes(error.status);

                // TO BE CONTINUED
                setDetailState((previous) => {
                    const hasExistingTicket =
                        previous.workspaceSlug ===
                        workspaceSlug &&
                        previous.ticketId === ticketId &&
                        Boolean(previous.ticket);

                    if (
                        accessUnavailable ||
                        !hasExistingTicket
                    ) {
                        return {
                            workspaceSlug,
                            ticketId,
                            ticket: null,
                            error: message,
                            isRefreshing: false,
                            refreshError: null,
                        };
                    }

                    return {
                        ...previous,
                        error: null,
                        isRefreshing: false,
                        refreshError: message,
                    };
                })
            }
        }

        function scheduleRefresh() {
            if (cancelled) {
                return;
            }

            // Invalidate any outstanding response.
            requestVersion += 1;

            controller?.abort();

            setDetailState((previous) => {
                const isMatchingTicket =
                    previous.workspaceSlug ===
                    workspaceSlug &&
                    previous.ticketId === ticketId;

                if (!isMatchingTicket) {
                    return {
                        workspaceSlug,
                        ticketId,
                        ticket: null,
                        error: null,
                        isRefreshing: true,
                        refreshError: null,
                    };
                }

                return {
                    ...previous,
                    error: null,
                    isRefreshing: true,
                    refreshError: null,
                };
            });

            // Consolidate closely spaced refresh triggers.
            if (refreshTimeout !== null) {
                return;
            }

            refreshTimeout = setTimeout(
                loadTicket,
                100
            );
        }

        function handleTicketUpdated(payload) {
            const updatedTicketId =
                getEntityId(payload?.ticket);

            if (
                updatedTicketId !== String(ticketId)
            ) {
                return;
            }

            scheduleRefresh();
        }

        function handleSocketConnect() {
            scheduleRefresh();
        }

        refreshTicketRef.current = scheduleRefresh;

        socket.on(
            "ticket:updated",
            handleTicketUpdated
        );

        socket.on(
            "connect",
            handleSocketConnect
        );

        // Initial authoritative ticket request.
        refreshTimeout = setTimeout(
            loadTicket,
            0
        );

        return () => {
            cancelled = true;

            controller?.abort();

            if (refreshTimeout !== null) {
                clearTimeout(refreshTimeout);
            }

            if (
                refreshTicketRef.current ===
                scheduleRefresh
            ) {
                refreshTicketRef.current = null;
            }

            socket.off(
                "ticket:updated",
                handleTicketUpdated
            );

            socket.off(
                "connect",
                handleSocketConnect
            );
        };
    }, [workspaceSlug, ticketId]);

    useEffect(() => {
        if (
            !workspaceSlug ||
            !ticketId
        ) {
            return;
        }

        function joinTicketRoom() {
            socket.emit(
                "ticket:join",
                {
                    ticketId,
                },
                (response) => {
                    if (!response?.success) {
                        console.error(
                            "Unable to join ticket room",
                            response
                        );
                    }
                }
            );
        }

        if (socket.connected) {
            joinTicketRoom();
        }

        socket.on(
            "connect",
            joinTicketRoom
        );

        return () => {
            socket.off(
                "connect",
                joinTicketRoom
            );

            if (socket.connected) {
                socket.emit(
                    "ticket:leave",
                    {
                        ticketId,
                    }
                );
            }
        };
    }, [
        workspaceSlug,
        ticketId
    ]);

    const isMatchingDetail =
        detailState.workspaceSlug === workspaceSlug &&
        detailState.ticketId === ticketId;

    const isLoading =
        !isMatchingDetail ||
        (
            detailState.isRefreshing &&
            !detailState.ticket
        );

    const ticket =
        isMatchingDetail
            ? detailState.ticket
            : null;

    const error =
        isMatchingDetail
            ? detailState.error
            : null;

    const isRefreshing =
        isMatchingDetail &&
        detailState.isRefreshing;

    const refreshError =
        isMatchingDetail
            ? detailState.refreshError
            : null;

    const assigneeId = getEntityId(
        ticket?.assignedTo
    );

    const assignee =
        (members ?? []).find(
            (member) =>
                String(
                    member?.user?.id ?? ""
                ) === assigneeId
        );

    const customer =
        ticket?.customer &&
            typeof ticket.customer === "object"
            ? ticket.customer.name ??
            getEntityId(ticket.customer)
            : ticket?.customer ?? "Not specified";

    return (
        <section
            className="ticket-details"
            aria-label="Ticket details"
        >
            <div className="ticket-details-sticky-top">
                <header className="ticket-details-header">
                    <div className="ticket-details-heading">
                        <span className="ticket-details-reference">
                            {ticket
                                ? ticket.reference ??
                                `#${ticket.ticketNumber}`
                                : "Ticket Details"}
                        </span>

                        {ticket && (
                            <h3>{ticket.subject}</h3>
                        )}
                    </div>

                    <button type="button"
                        className="button button-secondary"
                        onClick={onClose}
                    >
                        Close
                    </button>
                </header>

                {ticket && (
                    <div className="ticket-details-summary">
                        <span>
                            <strong>Status:</strong>{" "}
                            {formatLabel(ticket.status)}
                        </span>

                        <span>
                            <strong>Priority:</strong>{" "}
                            {formatLabel(ticket.priority)}
                        </span>

                        <span>
                            <strong>Assigned:</strong>{" "}
                            {!assigneeId
                                ? "Unassigned"
                                : assignee?.user?.name ??
                                "Unavailable"}
                        </span>
                    </div>
                )}
            </div>

            {isLoading ? (
                <p>Loading ticket details...</p>
            ) : error ? (
                <div className="ticket-refresh-notice ticket-refresh-notice--error">
                    <p role="alert">
                        Unable to load ticket: {error}
                    </p>

                    <button
                        type="button"
                        className="button button-secondary"
                        onClick={requestTicketRefresh}
                    >
                        Retry loading ticket
                    </button>
                </div>
            ) : ticket ? (
                <>
                {isRefreshing && (
                    <div 
                        className="ticket-refresh-notice ticket-refresh-notice--loading"
                        role="status"
                    >
                        Synchronizing ticket information...
                    </div>
                )}

                {refreshError && (
                    <div className="ticket-refresh-notice ticket-refresh-notice--warning">
                        <p role="alert">
                            Unable to refresh ticket information.
                            Displayed details may be outdated.
                        </p>

                        <p>
                            Assignment changes are temporarily
                            disabled until the ticket is refreshed.
                        </p>

                        <button 
                            type="button"
                            className="button button-secondary"
                            onClick={requestTicketRefresh}
                            disabled={isRefreshing}
                        >
                            Refresh ticket
                        </button>
                    </div>
                )}
                    <div className="ticket-details-grid">
                        <div>
                            <span>Status</span>
                            <strong>
                                {formatLabel(ticket.status)}
                            </strong>
                        </div>

                        <div>
                            <span>Priority</span>
                            <strong>
                                {formatLabel(ticket.priority)}
                            </strong>
                        </div>

                        <div>
                            <span>Assigned to</span>
                            <strong>
                                {!assigneeId
                                    ? "Unassigned"
                                    : assignee?.user.name ??
                                    "Assigned member unavailable"}
                            </strong>
                        </div>

                        <div>
                            <span>Customer</span>
                            <strong>{customer}</strong>
                        </div>

                        <div>
                            <span>Created</span>
                            <strong>
                                {formatDate(ticket.createdAt)}
                            </strong>
                        </div>

                        <div>
                            <span>Last updated</span>
                            <strong>
                                {formatDate(ticket.updatedAt)}
                            </strong>
                        </div>
                    </div>

                    <div className="ticket-description">
                        <h4>Description</h4>

                        <p>
                            {ticket.description ??
                                "No description available."}
                        </p>
                    </div>

                    {Array.isArray(ticket.tags) &&
                        ticket.tags.length > 0 && (
                            <div>
                                <h4>Tags</h4>

                                <p>
                                    {ticket.tags.join(", ")}
                                </p>
                            </div>
                        )}

                    <TicketMetadataEditor
                        workspaceSlug={workspaceSlug}
                        ticketId={ticketId}
                        ticket={ticket}
                    />

                    <TicketDescriptionEditor
                        workspaceSlug={workspaceSlug}
                        ticketId={ticketId}
                        ticket={ticket}
                    />

                    <div className="ticket-action-panel">
                        <TicketStatusControl
                            workspaceSlug={workspaceSlug}
                            ticketId={ticketId}
                            status={ticket.status}
                        />

                        <TicketPriorityControl
                            workspaceSlug={workspaceSlug}
                            ticketId={ticketId}
                            priority={ticket.priority}
                        />

                        <TicketAssignmentControl
                            key={`${workspaceSlug}:${ticketId}`}
                            workspaceSlug={workspaceSlug}
                            ticketId={ticketId}
                            assignedTo={ticket.assignedTo}
                            status={ticket.status}
                            refreshedBlocked={
                                isRefreshing ||
                                Boolean(refreshError)
                            }
                            onRefresh={requestTicketRefresh}
                        />

                        <TicketLifecycleControl
                            workspaceSlug={workspaceSlug}
                            ticketId={ticketId}
                            ticket={ticket}
                        />
                    </div>

                    <div className="ticket-details-tabs">
                        <div className="ticket-details-tab-list"
                            role="tablist"
                            aria-label="Ticket information">
                            <button type="button"
                                role="tab"
                                aria-selected={
                                    activeTab === "conversation"
                                }
                                className={
                                    activeTab === "conversation"
                                        ? "ticket-details-tab active"
                                        : "ticket-details-tab"
                                }
                                onClick={() => {
                                    setActiveTab("conversation");
                                }}
                            >
                                Conversation
                            </button>

                            <button type="button"
                                role="tab"
                                aria-selected={
                                    activeTab === "activity"
                                }
                                className={
                                    activeTab === "activity"
                                        ? "ticket-details-tab active"
                                        : "ticket-details-tab"
                                }
                                onClick={() => {
                                    setActiveTab("activity");
                                }}
                            >
                                Activity
                            </button>
                        </div>

                        <div className="ticket-details-tab-content">
                            {activeTab === "conversation" && (
                                <TicketMessageTimeline
                                    workspaceSlug={workspaceSlug}
                                    ticketId={ticketId}
                                    ticketStatus={ticket.status}
                                />
                            )}

                            {activeTab === "activity" && (
                                <TicketActivityTimeline
                                    workspaceSlug={workspaceSlug}
                                    ticketId={ticketId}
                                />
                            )}
                        </div>
                    </div>
                </>
            ) : null}
        </section>
    );
}
