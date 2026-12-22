import {
    useCallback,
    useEffect,
    useMemo,
    useState,
} from "react";

import {
    getTicketWWorkloadRequest,
} from "../api/ticketApi.js";

import {
    useAuth,
} from "../auth/useAuth.js";

export default function useTicketWorkload(
    workspaceSlug,
    {
        enabled = true,
    } = {}
) {
    const { user } = useAuth();

    const viewerId = 
        user?.id ??
        user?._id ??
        user?.userId ??
        null;

    const [refreshVersion, setRefreshVersion] = useState(0);
    const [result, setResult] = useState(null);
    
    const scopeKey =
        enabled &&
        workspaceSlug &&
        viewerId
            ? JSON.stringify([
                workspaceSlug,
                String(viewerId),
            ])
            : null;

    const requestKey = useMemo(
        () => ({
            scopeKey,
            refreshVersion,
        }),
        [
            scopeKey,
            refreshVersion,
        ]
    );

    const refresh = useCallback(
        () => {
            setRefreshVersion(
                (previousVersion) =>
                    previousVersion + 1
            );
        },
        []
    );

    useEffect(
        () => {
            if (!scopeKey) {
                return;
            }

            const controller = 
                new AbortController();

            let active = true;

            async function loadWorkload() {
                try {
                    const response =
                        await getTicketWWorkloadRequest(
                            workspaceSlug,
                            {
                                signal: controller.signal,
                            }
                        );

                    if (
                        !active ||
                        controller.signal.aborted
                    ) {
                        return;
                    }

                    setResult({
                        scopeKey,
                        requestKey,

                        workload: response.data.workload,
                        error: null,
                    });
                } catch (requestError) {
                    if (
                        !active ||
                        controller.signal.aborted
                    ) {
                        return;
                    }

                    const accessDenied = [
                        401,
                        403,
                        404,
                    ].includes(
                        requestError?.status
                    );

                    setResult(
                        (previousResult) => ({
                            scopeKey,
                            requestKey,

                            workload:
                                !accessDenied &&
                                previousResult?.scopeKey ===
                                    scopeKey
                                    ? previousResult.workload
                                    : null,

                            error: requestError,
                        })
                    );
                }
            }

            void loadWorkload();

            return () => {
                active = false;

                controller.abort();
            };
        },

        [
            workspaceSlug,
            scopeKey,
            requestKey,
        ]
    );

    const scopedResult = 
        scopeKey &&
        result.scopeKey === scopeKey
            ? result
            : null;

    const workload =
        scopedResult?.workload ?? null;

    const isPending =
        Boolean(scopeKey) &&
        scopedResult?.requestKey !==
            requestKey;

    const error =
        isPending
            ? null
            : scopedResult?.error ?? null;

    const isLoading = 
        isPending &&
        workload === null;

    const isRefreshing =
        isPending &&
        workload !== null;

    const isStale = 
        workload !== null &&
        (
            isPending ||
            error !== null
        );

    return {
        workload,
        error,
        isLoading,
        isRefreshing,
        isStale,
        isEnabled: Boolean(scopeKey),
        refresh,
    };
}