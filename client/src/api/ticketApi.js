import { apiRequest } from "./apiClient.js";

const API_BASE_URL = (
    import.meta.env.VITE_API_URL ||
    "http://localhost:5000/api"
).replace(/\/+$/, "");

export async function getWorkspaceTicketsRequest(
    workspaceSlug,
    {
        signal,
        view = "active",
        page = 1,
        limit = 25,
        search = "",
        status = "all",
        priority = "all",
        sort = "updated_desc",
    } = {}
) {
    if (!workspaceSlug) {
        throw new Error("Workspace slug is required");
    }

    const params = new URLSearchParams({
        view,
        page: String(page),
        limit: String(limit),
        sort,
    });

    if (search.trim()) {
        params.set("search", search.trim());
    }

    if (status && status !== "all") {
        params.set("status", status);
    }

    if (priority && priority !== "all") {
        params.set("priority", priority);
    }

    const url =
        `${API_BASE_URL}/workspaces/` +
        `${encodeURIComponent(workspaceSlug)}/tickets?` +
        params.toString();

    const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal,
        headers: {
            Accept: "application/json",
        },
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result?.message ||
            result?.error?.message ||
            `Unable to load tickets (${response.status})`
        );
    }

    return result;
}

export async function getTicketQueueSummaryRequest(
    workspaceSlug,
    { signal } = {}
) {
    if (!workspaceSlug) {
        throw new Error("Workspace slug is required")
    }

    const url = 
        `${API_BASE_URL}/workspaces/` +
        `${encodeURIComponent(workspaceSlug)}/tickets/queue-summary`;

    const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal,
        headers: {
            Accept: "application/json",
        },
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result?.message ||
            result?.error?.message ||
            `Unable to load queue summary (${response.status})`
        );
    }

    return result;
}

export async function getTicketByIdRequest(
    workspaceSlug,
    ticketId,
    { signal } = {}
) {
    if (!workspaceSlug || !ticketId) {
        throw new Error(
            "Workspace slug and ticket ID are required"
        );
    }

    return apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}` +
        `/tickets/${encodeURIComponent(ticketId)}`,
        {
            method: "GET",
            signal
        }
    );
}

export async function getTicketActivitiesRequest(
    workspaceSlug,
    ticketId,
    {
        signal,
    } = {}
) {
    const url =
        `${API_BASE_URL}/workspaces/` +
        `${encodeURIComponent(workspaceSlug)}/tickets/` +
        `${encodeURIComponent(ticketId)}/activities`;

    const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal,
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result?.message ||
            `Unable to load ticket activities (${response.status})`
        );
    }

    return result;
}

export async function updateTicketAssignmentRequest(
    workspaceSlug,
    ticketId,
    input
) {
    if (!workspaceSlug || !ticketId) {
        throw new Error(
            "Workspace slug and ticket ID are required"
        );
    }
    
    if (
        !input ||
        !Object.hasOwn(input, "assignedTo") ||
        !Object.hasOwn(input, "expectedAssignedTo") ||
        input.assignedTo === undefined ||
        input.expectedAssignedTo === undefined
    ) {
        throw new Error(
            "assignedTo and expectedAssignedTo are required"
        )
    }

    return apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}` +
        `/tickets/${encodeURIComponent(ticketId)}/assignment`,
        {
            method: "PATCH",
            body: JSON.stringify(input),
        }
    );
}

export async function claimTicketRequest(
    workspaceSlug,
    ticketId
) {
    if (!workspaceSlug || !ticketId) {
        throw new Error(
            "Workspace slug and ticket ID are required"
        );
    }

    return apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}` +
        `/tickets/${encodeURIComponent(ticketId)}/claim`,
        {
            method: "PATCH",
        }
    );
}

export async function updateTicketStatusRequest(
    workspaceSlug,
    ticketId,
    input
) {
    const url =
        `${API_BASE_URL}/workspaces/` +
        `${encodeURIComponent(workspaceSlug)}/tickets/` +
        `${encodeURIComponent(ticketId)}/status`;

    const response = await fetch(url, {
        method: "PATCH",
        headers: {
            "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(input),
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result?.message ||
            `Unable to update ticket status (${response.status})`
        );
    }

    return result;
}

export async function updateTicketRequest(
    workspaceSlug,
    ticketId,
    input
) {
    const url =
        `${API_BASE_URL}/workspaces/` +
        `${encodeURIComponent(workspaceSlug)}/tickets/` +
        `${encodeURIComponent(ticketId)}`;

    const response = await fetch(url, {
        method: "PATCH",
        headers: {
            "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(input),
    });

    const result =
        await response.json();

    if (!response.ok) {
        throw new Error(
            result?.message ||
            `Unable to update ticket (${response.status})`
        );
    }

    return result;
}

export async function getWorkspaceContextRequest(
    workspaceSlug,
    { signal } = {}
) {
    if (!workspaceSlug) {
        throw new Error("Workspace slug is required");
    }

    const url =
        `${API_BASE_URL}/workspaces/` +
        `${encodeURIComponent(workspaceSlug)}/context`;

    const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal,

    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result?.message ||
            result?.error?.message ||
            `Unable to load workspace context (${response.status})`
        );
    }

    return result;
}

export async function createWorkspaceTicketRequest(
    workspaceSlug,
    input,
    { signal } = {}
) {
    if (!workspaceSlug) {
        throw new Error("Workspace slug is required");
    }

    return apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}/tickets`,
        {
            method: "POST",
            body: JSON.stringify(input),
            signal,
        }
    );
}

function isValidWorkloadCounts(value) {
    if (!value || typeof value !== "object") {
        return false;
    }

    return [
        "active",
        "open",
        "inProgress",
        "waitingOnCustomer",
    ].every(
        (key) =>
            Number.isSafeInteger(value[key]) &&
        value[key] >= 0
    );
}

export async function getTicketWorkloadRequest(
    workspaceSlug,
    { signal } = {}
) {
    if (!workspaceSlug) {
        throw new Error(
            "Workspace slug is required"
        );
    }

    const response = await apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}` +
        `/tickets/workload`,
        {
            method: "GET",
            signal,
        }
    );

    const workload = 
        response?.data?.workload;

    if (
        response?.success !== true ||
        !workload ||
        !isValidWorkloadCounts(workload.totals) ||
        !isValidWorkloadCounts(workload.unassigned) ||
        !isValidWorkloadCounts(workload.eligibleAssigned) ||
        !isValidWorkloadCounts(workload.unavailableAssigned) ||
        !Array.isArray(workload.members) ||
        !workload.members.every(
            (member) =>
                typeof member?.userId === "string" &&
                typeof member.role === "string" &&
                isValidWorkloadCounts(member)
        )
    ) {
        throw new Error(
            "The server returned invalid workload data"
        );
    }

    return response;
}