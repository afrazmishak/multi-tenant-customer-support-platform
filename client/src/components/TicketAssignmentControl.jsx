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
    onRefresh,
}) {
    const {
        members,
        directoryLoading,
    } = useWorkspacePresence();

    const [draft, setDraft] = useState(null);

    const [isUpdating, setIsUpdating] = useState(false);

    const [notice, setNotice] = useState(null);

    const assignmentInFlightRef = useRef(false);

    const currentAssigneeId = getEntityId(assignedTo);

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

    console.log("[ASSIGNMENT CONTROL DEBUG]", {
        workspaceSlug,
        ticketId,
        currentAssigneeId,
        selectedAssigneeId,
        selectedMemberIsAvailable,
        draft,
        assignableMembers: assignableMembers.map(
            (member) => ({
                id: getEntityId(member.user),
                name: member.user?.name,
                role: member.role,
            })
        ),
    });

    const isClosed =
        status === "closed";

    const controlsDisabled =
        directoryLoading ||
        isUpdating ||
        isClosed ||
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
                setNotice({
                    type: "error",
                    message:
                        requestError.message +
                        " Review the refreshed ticket before retrying.",
                });
            }
        } finally {
            assignmentInFlightRef.current = false;

            setIsUpdating(false);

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

                    return (
                        <option
                            key={userId}
                            value={userId}
                        >
                            {`${userName} (${role})`}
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
                    onClick={handleApplyAssignment}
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

            {notice && (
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
        </section>
    );
}