import { apiRequest } from "./apiClient.js";

export async function getWorkspaceCustomerRequest(
    workspaceSlug,
    {
        search = "",
        page = 1,
        limit = 20,
        isArchived,
        signal,
    } = {}
) {
    if (!workspaceSlug) {
        throw new Error(
            "Workspace slug is required"
        );
    }

    const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
    });

    if (search.trim()) {
        params.set("search", search.trim());
    }

    if (typeof isArchived === "boolean") {
        params.set(
            "isArchived",
            String(isArchived)
        );
    }

    const response = await apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}/customers?${params.toString()}`,
        {
            method: "GET",
            signal,
        }
    );

    const data = response?.data;

    if (
        !Array.isArray(data?.customers) ||
        !data?.pagination
    ) {
        throw new Error(
            "Unexpected customer list response structure"
        );
    }

    return data;
}

