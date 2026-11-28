import { useState } from "react";
import { useTickets } from "../hooks/useTickets.js";
import "./TicketQueuePage.css";

const QUEUE_VIEWS = [
    { label: "Active", value: "active" },
    { label: "Awaiting Response", value: "awaiting_response" },
    { label: "Mine", value: "mine" },
    { label: "Unassigned", value: "unassigned" },
    { label: "Stale", value: "stale" },
    { label: "All", value: "all" },
];

const STATUS_LABELS = {
    open: "Open",
    in_progress: "In Progress",
    waiting_on_customer: "Waiting on Customer",
    resolved: "Resolved",
    closed: "Closed",
};

function formatDate(value) {
    if (!value) return "-";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "-";
    }

    return date.toLocaleString();
}

export default function TicketQueuePage({
    workspaceSlug,
}) {
    const [view, setView] = useState("active");
    const [page, setPage] = useState(1);
    const [searchInput, setSearchInput] = useState("");
    const [search, setSearch] = useState("");
    const [priority, setPriority] = useState("");
    const [status, setStatus] = useState("");
    const [sort, setSort] = useState("updated_desc");

    const {
        tickets,
        pagination,
        loading,
        error,
    } = useTickets({
        workspaceSlug,
        view,
        page,
        limit: 25,
        search,
        priority,
        status,
        sort,
    });

    function changeView(nextView) {
        setView(nextView);
        setPage(1);
    }

    function handleSearch(event) {
        event.preventDefault();

        setSearch(searchInput.trim());
        setPage(1);
    }

    function handlePriorityChange(event) {
        setPriority(event.target.value);
        setPage(1);
    }

    function handleStatusChange(event) {
        setStatus(event.target.value);
        setPage(1);
    }

    function handleSortChange(event) {
        SVGAnimateTransformElement(event.target.value);
        setPage(1);
    }

    function clearFilters() {
        setSearchInput("");
        setSearch("");
        setPriority("");
        setStatus("");
        setSort("updated_desc");
        setPage(1);
    }

    return (
        <main className="ticket-queue">
            <header className="ticket-queue__header">
                <div>
                    <h1>Ticket Queue</h1>
                    <p>Manage customer support requests across your workspace.</p>
                </div>
            </header>

            <nav className="ticket-queue__tabs"
                aria-label="Ticket queue views"
            >
                {QUEUE_VIEWS.map((item) => (
                    <button
                        key={item.value}
                        type="button"
                        className={
                            view === item.value
                                ? "ticket-tab ticket-tab--active"
                                : "ticket-tab"
                        }
                        aria-current={
                            view === item.value
                                ? "page"
                                : undefined
                        }
                        onClick={() =>
                            changeView(item.value)
                        }
                    >
                        {item.label}
                    </button>
                ))}
            </nav>

            {workspaceSlug && (
                <div className="ticket-queue__controls">
                    <form
                        onSubmit={handleSearch}
                        className="ticket-queue__search"
                        role="search"
                    >
                        <input 
                            type="search"
                            aria-label="Search tickets"
                            placeholder="Search tickets..."
                            value={searchInput}
                            onChange={(event) =>
                                setSearchInput(event.target.value)
                            }
                            maxLength={120}
                        />

                        <button type="submit">
                            Search
                        </button>
                    </form>

                    <div className="ticket-queue__filters">
                        <label>
                            Priority
                            <select 
                                value={priority} 
                                onChange={handlePriorityChange}>
                                    <option value="">All priorities</option>
                                    <option value="urgent">Urgent</option>
                                    <option value="high">High</option>
                                    <option value="normal">Normal</option>
                                    <option value="low">Low</option>
                                </select>
                        </label>

                        <label>
                            Status
                            <select 
                                value={status} 
                                onChange={handleStatusChange}>
                                    <option value="">All Statuses</option>
                                    <option value="open">Open</option>
                                    <option value="in_progress">In Progress</option>
                                    <option value="waiting_on_progress">Waiting on Progress</option>
                                    <option value="resolved">Resolved</option>
                                    <option value="closed">Closed</option>
                                </select>
                        </label>

                        <label>
                            Sort By
                            <select 
                                value={sort} 
                                onChange={handleSortChange}>
                                    <option value="updated_desc">
                                        Recently Updated
                                    </option>
                                    <option value="updated_asc">
                                        Oldest Updated
                                    </option>
                                    <option value="priority_desc">
                                        Highest Priority
                                    </option>
                                    <option value="priority_low">
                                        Lowest Priority
                                    </option>
                                    <option value="created_desc">
                                        Newest Created
                                    </option>
                                    <option value="created_asc">
                                        Oldest Created
                                    </option>
                                </select>
                        </label>
                        
                        <button 
                            type="button"
                            onClick={clearFilters}
                        >
                            Clear Filters
                        </button>
                    </div>
                </div>
            )}

            {!workspaceSlug && (
                <p role="alert" className="ticket-error">
                    Select a workspace to view tickets.
                </p>
            )}

            {workspaceSlug && (
                <section className="ticket-queue__content">
                    {loading && (
                        <p role="status" className="ticket-state">
                            Loading tickets...
                        </p>
                    )}

                    {!loading && error && (
                        <p role="alert"
                            className="ticket-error">
                            {error}
                        </p>
                    )}

                    {!loading &&
                        !error &&
                        tickets.length === 0 && (
                            <p className="ticket-stale">
                                No tickets found in this queue.
                            </p>
                        )}

                    {!loading &&
                        !error &&
                        tickets.length > 0 && (
                            <div className="ticket-table-wrapper">
                                <table className="ticket-table">
                                    <thead>
                                        <tr>
                                            <th>Reference</th>
                                            <th>Subject</th>
                                            <th>Priority</th>
                                            <th>Status</th>
                                            <th>Last Activity</th>
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {tickets.map((ticket) => (
                                            <tr key={ticket._id}>
                                                <td>{ticket.reference ??
                                                    `#${ticket.ticketNumber}`}
                                                </td>

                                                <td>
                                                    {ticket.subject}
                                                </td>

                                                <td>
                                                    <span
                                                        className={
                                                            `ticket-priority ticket-priority--${ticket.priority}`
                                                        }
                                                    >
                                                        {ticket.priority}
                                                    </span>
                                                </td>

                                                <td>
                                                    {STATUS_LABELS[
                                                        ticket.status
                                                    ] ?? ticket.status}
                                                </td>

                                                <td>
                                                    {formatDate(
                                                        ticket.lastActivityAt ??
                                                        ticket.updatedAt
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                    {!loading && !error && pagination && (
                        <footer className="ticket-queue__footer">
                            <p>
                                Total tickets:{" "}
                                {pagination.totalTickets}
                            </p>

                            <div className="ticket-pagination">
                                <button
                                    type="button"
                                    disabled={
                                        !pagination.hasPreviousPage
                                    }
                                    onClick={() =>
                                        setPage((current) =>
                                            Math.max(
                                                1,
                                                current - 1
                                            )
                                        )
                                    }
                                >
                                    Previous
                                </button>

                                <span>
                                    Page {pagination.page} of {" "}
                                    {Math.max(
                                        pagination.totalPages,
                                        1
                                    )}
                                </span>

                                <button
                                    type="button"
                                    disabled={
                                        !pagination.hasNextPage
                                    }
                                    onClick={() =>
                                        setPage((current) =>
                                            current + 1
                                        )
                                    }
                                >
                                    Next
                                </button>
                            </div>
                        </footer>
                    )}
                </section>
            )}
        </main>
    );
}