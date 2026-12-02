import { apiRequest } from "./apiClient.js";

export async function getWorkspaceCustomerRequest(
    workspaceSlug,
    { signal } = {}
) {
    if (!workspaceSlug) {
        throw new Error(
            "Workspace slug is required"
        );
    }

    return apiRequest(
        `/workspaces/${encodeURIComponent(workspaceSlug)}/customers`,
        {
            method: "GET",
            signal,
        }
    );
}