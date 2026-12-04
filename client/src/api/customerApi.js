import { apiRequest } from "./apiClient.js";

export async function getWorkspaceCustomerRequest(
    workspaceSlug,
    {
        search = "",
        page = 1,
        limit,
        signal,
    } = {}
) {
    if (!workspaceSlug) {
        throw new Error("Workspace slug is required");
    }

    const params = new URLSearchParams({
        page: String(page),
        isArchived: false,
    });

    if (search.trim()) {
        params.set("search", search.trim());
    }

    if (limit !== undefined) {
        params.set("limit", String(limit));
    }

    const response = await apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}/customers?${params}`,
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
            "Unexpected customer list response"
        );
    }

    return data;
}

