import {
    useState,
    useRef,
} from "react";

import {
    updateTicketAssignmentRequest,
} from "../api/ticketApi.js";

import {
    useWorkspacePresence,
} from "../context/WorkspacePresenceContext.js";

import useTicketWorkload from "../hooks/useTicketWorkload.js";

function getEntityId(value) {
    if (!value) {
        return null;
    }

    if (typeof value === "string") {
        return value;
    }

    return String(
        value.id ?? value._id ?? ""
    ) || null;
}

export default function TicketAssignmentControl({
    workspaceSlug,
    ticketId,
    assignedTo,
    status,
    refreshBlocked = false,
    onRefresh,
}) {
    const {
        members,
        directoryLoading,
    } = useWorkspacePresence();

    const {
        workload,
        error: workloadError,
        isLoading: workloadLoading,
        isRefreshing: workloadRefreshing,
        isStale: workloadStale,
        isEnabled: workloadEnabled,
        refresh: refreshWorkload,
    } = useTicketWorkload(workspaceSlug);

    const [draft, setDraft] = useState(null);

    const [isUpdating, setIsUpdating] = useState(false);

    const [notice, setNotice] = useState(null);

    const assignmentInFlightRef = useRef(false);

    const unassignmentDialogRef = useRef(null);

    const unassignmentCancelRef = useRef(null);

    const currentAssigneeId =
        getEntityId(assignedTo);

    const memberWorkloadById = new Map(
        (workload?.members ?? []).map(
            (member) => [
                String(member.userId),
                member,
            ]
        )
    );

    const assignableMembers =
        (members ?? []).filter((member) => {
            const role = String(
                member.role ?? ""
            ).toLowerCase();

            return [
                "owner",
                "admin",
                "agent"
            ].includes(role);
        });

    const currentMember =
        (members ?? []).find(
            (member) =>
                getEntityId(member.user) ===
                currentAssigneeId
        );

    const currentAssigneeName =
        currentAssigneeId === null
            ? "Unassigned"
            : currentMember?.user?.name ??
            "Assigned member unavailable";

    const selectedAssigneeId =
        draft
            ? draft.assignedTo
            : currentAssigneeId;

    const draftIsStale =
        draft !== null &&
        draft.expectedAssignedTo !==
        currentAssigneeId;

    const selectedMemberIsAvailable =
        selectedAssigneeId === null ||
        assignableMembers.some(
            (member) =>
                getEntityId(member.user) ===
                selectedAssigneeId
        );

    const isClosed =
        status === "closed";

    const controlsDisabled =
        !workspaceSlug ||
        !ticketId ||
        directoryLoading ||
        isUpdating ||
        isClosed ||
        refreshBlocked ||
        assignedTo === undefined;

    const canSubmit =
        draft !== null &&
        !draftIsStale &&
        selectedMemberIsAvailable &&
        draft.assignedTo !== currentAssigneeId &&
        !controlsDisabled;

    function handleAssignmentChange(event) {
        const nextAssigneeId =
            event.target.value || null;

        console.log("[ASSIGNMENT SELECTION]", {
            nextAssigneeId,
            currentAssigneeId,
        });

        setNotice(null);

        if (
            nextAssigneeId === currentAssigneeId
        ) {
            setDraft(null);
            return;
        }

        setDraft({
            assignedTo: nextAssigneeId,
            expectedAssignedTo: currentAssigneeId,
        });
    }

    function handleCancel() {
        setDraft(null);
        setNotice(null);
    }

    function handleAssignmentAction() {
        if (
            !canSubmit ||
            assignmentInFlightRef.current
        ) {
            return;
        }

        if (draft.assignedTo === null) {
            unassignmentDialogRef.current?.showModal();

            unassignmentCancelRef.current?.focus();

            return;
        }

        handleApplyAssignment();
    }

    function handleCancelUnassignment() {
        unassignmentDialogRef.current?.close();
    }

    function handleConfirmUnassignment() {
        if (
            !canSubmit ||
            assignmentInFlightRef.current ||
            draft?.assignedTo !== null
        ) {
            return;
        }

        unassignmentDialogRef.current?.close();

        handleApplyAssignment();
    }

    async function handleApplyAssignment() {
        if (
            !canSubmit ||
            assignmentInFlightRef.current
        ) {
            return;
        }

        assignmentInFlightRef.current = true;

        setIsUpdating(true);
        setNotice(null);

        try {
            console.log("[ASSIGNMENT REQUEST DEBUG]", {
                workspaceSlug,
                ticketId,
                draft,
            });

            const response =
                await updateTicketAssignmentRequest(
                    workspaceSlug,
                    ticketId,
                    draft
                );

            if (
                response?.success !== true ||
                !response?.data?.ticket
            ) {
                throw new Error(
                    "Unable to confirm the assignment response"
                );
            }

            setDraft(null);

            setNotice({
                type: "success",
                message:
                    response.message ??
                    "Ticket assignment updated successfully.",
            });
        } catch (requestError) {
            setDraft(null);

            if (
                requestError.code ===
                "TICKET_ASSIGNMENT_CONFLICT"
            ) {
                setNotice({
                    type: "warning",
                    message:
                        "Ticket ownership has changed. Review the current assignee before try again.",
                });
            } else if (
                requestError.status === 409
            ) {
                setNotice({
                    type: "warning",
                    message: requestError.message,
                });
            } else {
                const outcomeUncertain =
                    !requestError.status ||
                    requestError.status >= 500 ||
                    requestError.code ===
                        "INVALID_SERVER_RESPONSE";

                setNotice({
                    type: outcomeUncertain
                        ? "warning"
                        : "error",
                    
                    message: outcomeUncertain
                        ? "Unable to confirm the assignment result. Review the latest ticket ownership before retrying."
                        : requestError.message,
                });
            }
        } finally {
            assignmentInFlightRef.current = false;
            
            setIsUpdating(false);            
            
            refreshWorkload();
            
            onRefresh?.();
        }
    }

    const actionLabel =
        selectedAssigneeId === null
            ? "Unassign"
            : currentAssigneeId === null
                ? "Assign"
                : "Reassign";

    return (
        <section className="ticket-assignment-control">
            <div className="ticket-assignment-workload">
                {workloadLoading && (
                    <p role="status">
                        Loading workspace workload...
                    </p>
                )}

                {workload && (
                    <>
                        <p>
                            Active workspace tickets:{" "}
                            <strong>
                                {workload.totals.active}
                            </strong>
                        </p>

                        <p>
                            Unassgined tickets:{" "}
                            <strong>
                                {workload.unassigned.active}
                            </strong>
                        </p>

                        {workload.unavailableAssigned.active > 0 && (
                            <p role="status">
                                Assigned to unavailable members:{" "}
                                <strong>
                                    {workload.unavailableAssigned.active}
                                </strong>
                            </p>
                        )}
                    </>
                )}

                {workloadRefreshing && (
                    <p role="status">
                        Refreshing workload...
                    </p>
                )}

                {workloadError && (
                    <p role="alert">
                        {workloadStale
                            ? "Unable to refresh workload. Previously loaded counts may be outdated."
                            : "Workspace workload is currently unavailable."}
                    </p>
                )}

                <button 
                    type="button"
                    className="button button-secondary"
                    onClick={refreshWorkload}
                    disabled={
                        !workloadEnabled ||
                        !workloadLoading ||
                        !workloadRefreshing
                    }
                    aria-busy={
                        workloadLoading ||
                        workloadRefreshing
                    }
                >
                    Refresh workload
                </button>
            </div>

            <div>
                <span>Current assignee</span>
                <p>
                    <strong>
                        {currentAssigneeName}
                    </strong>
                </p>
            </div>

            <label
                htmlFor={`ticket-assignment-${ticketId}`}>
                Assign to
            </label>

            <select
                id={`ticket-assignment-${ticketId}`}
                value={selectedAssigneeId ?? ""}
                onChange={handleAssignmentChange}
                disabled={controlsDisabled}
            >
                <option value="">
                    Unassigned
                </option>

                {!selectedMemberIsAvailable &&
                    selectedAssigneeId !== null && (
                        <option
                            value={selectedAssigneeId}
                            disabled
                        >
                            Assigned member unavailable
                        </option>
                    )}

                {assignableMembers.map((member) => {
                    const userId =
                        getEntityId(member.user);

                    if (!userId) {
                        return null;
                    }

                    const userName =
                        member.user?.name ??
                        "Unnamed member";

                    const role = String(
                        member.role ?? ""
                    ).toUpperCase();

                    const memberWorkload = 
                        memberWorkloadById.get(userId);

                    const activeCount = 
                        memberWorkload?.active;

                    const workloadLabel = 
                        Number.isSafeInteger(activeCount)
                            ? ` . ${activeCount} active`
                            : workload
                                ? " . workload unavailable"
                                : "";

                    return (
                        <option
                            key={userId}
                            value={userId}
                        >
                            {`${userName} (${role})${workloadLabel}`}
                        </option>
                    );
                })}
            </select>

            <div className="ticket-assignment-actions">
                <button
                    type="button"
                    className="button"
                    disabled={!canSubmit}
                    aria-busy={isUpdating}
                    onClick={handleAssignmentAction}
                >
                    {isUpdating
                        ? "Updating..."
                        : actionLabel}
                </button>

                <button
                    type="button"
                    className="button button-secondary"
                    disabled={
                        draft === null ||
                        isUpdating
                    }
                    onClick={handleCancel}
                >
                    Cancel
                </button>
            </div>

            {directoryLoading && (
                <p>Loading workspace members...</p>
            )}

            {isClosed && (
                <p>
                    Closed tickets cannot be reassigned.
                </p>
            )}

            {draftIsStale && (
                <p role="alert">
                    Ticket ownership has changed.
                    Cancel or select the assignee again.
                </p>
            )}

            {
                notice && (
                    <p
                        className={`ticket-assignment-notice ticket-assignment-notice--${notice.type}`}
                        role={
                            notice.type === "success"
                                ? "status"
                                : "alert"
                        }
                    >
                        {notice.message}
                    </p>
                )}

                <dialog
                    ref={unassignmentDialogRef}
                    className="ticket-unassignment-dialog"
                    aria-labelledby={`unassignment-title-${ticketId}`}
                    aria-describedby={`unassignment-description-${ticketId}`}
                >
                    <div className="ticket-unassignment-dialog__header">
                        <h3 id={`unassignment-title-${ticketId}`}>
                            Unassign ticket?
                        </h3>
                    </div>

                    <div className="ticket-unassignment-dialog__body">
                        <p id={`unassignment-description-${ticketId}`}>
                            You are about to remove{" "}
                            <strong>{currentAssigneeName}</strong>
                            {" "}as the current assignee.
                        </p>

                        <p>
                            The ticket will become unassigned
                            and can be assigned to another
                            eligible workspace member.
                            Its current status will not change.
                        </p>

                        {draftIsStale && (
                            <p
                                className="ticket-assignment-notice ticket-assignment-notice--warning"
                                role="alert"
                            >
                                Ticket ownership has changed
                                while you were reviewing this
                                action. Cancel and review the
                                latest assignment before
                                trying again.
                            </p>
                        )}
                    </div>

                    <div className="ticket-assignment-dialog__actions">
                        <button
                            ref={unassignmentCancelRef} 
                            type="button"
                            className="button button-secondary"
                            onClick={handleCancelUnassignment}
                        >
                            Cancel
                        </button>

                        <button 
                            type="button"
                            className="button ticket-unassignment-confirm"
                            disabled={
                                !canSubmit ||
                                draft?.assignedTo !== null
                            }
                            onClick={handleConfirmUnassignment}
                        >
                            Confirm unassignment
                        </button>
                    </div>
                </dialog>
        </section>
    );
}