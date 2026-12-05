import { useState } from "react";

import CustomerSelector from "./CustomerSelector.jsx";

import {
    createWorkspaceTicketRequest,
} from "../api/ticketApi.js";

import "./CreateTicketForm.css";

export default function CreateTicketForm({
    workspaceSlug,
    onCreated,
    onCancel,
}) {
    const [selectedCustomer, setSelectedCustomer] =
        useState(null);

    const [subject, setSubject] = useState("");
    const [description, setDescription] = useState("");
    const [priority, setPriority] = useState("normal");

    const [isSubmitting, setIsSubmitting] = useState(false);

    const [error, setError] = useState("");

    async function handleSubmit(event) {
        event.preventDefault();

        if (isSubmitting) {
            return;
        }

        if (!selectedCustomer?._id) {
            setError("Please select a customer.");
            return;
        }

        const normalizedSubject = subject.trim();
        const normalizedDescription = description.trim();

        if (!normalizedSubject) {
            setError("Ticket subject is required");
            return;
        }

        if (!normalizedDescription) {
            setError("Ticket description is required");
            return;
        }

        setIsSubmitting(true);
        setError("");

        try {
            const response =
                await createWorkspaceTicketRequest(
                    workspaceSlug,
                    {
                        customerId: selectedCustomer._id,
                        subject: normalizedSubject,
                        description: normalizedDescription,
                        priority,
                    }
                );

            onCreated?.(response.data.ticket);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Unable to create the ticket."
            );
        } finally {
            setIsSubmitting(false);
        }
    }

    return (
        <section
            className="create-ticket-form"
            aria-labelledby="create-ticket-heading"
        >
            <h3 id="create-ticket-heading">
                Create New Ticket
            </h3>

            <p className="create-ticket-form__description">
                Register a new customer support request.
            </p>

            <form onSubmit={handleSubmit}>
                <CustomerSelector
                    workspaceSlug={workspaceSlug}
                    value={selectedCustomer}
                    onChange={setSelectedCustomer}
                    disabled={isSubmitting}
                />

                <label htmlFor="new-ticket-subject">
                    Subject
                </label>

                <input
                    id="new-ticket-subject"
                    type="text"
                    value={subject}
                    onChange={(event) =>
                        setSubject(event.target.value)
                    }
                    placeholder="Enter ticket subject"
                    required
                    disabled={isSubmitting}
                />

                <label htmlFor="new-ticket-description">
                    Description
                </label>

                <textarea
                    id="new-ticket-description"
                    value={description}
                    onChange={(event) =>
                        setDescription(event.target.value)
                    }
                    placeholder="Describe the issue"
                    rows={5}
                    required
                    disabled={isSubmitting}
                />

                <label htmlFor="new-ticket-priority">
                    Priority
                </label>

                <select
                    id="new-ticket-priority"
                    value={priority}
                    onChange={(event) =>
                        setPriority(event.target.value)
                    }
                    disabled={isSubmitting}
                >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                </select>

                {error & (
                    <p
                        role="alert"
                        className="create-ticket-form__error"
                    >
                        {error}
                    </p>
                )}

                <div className="create-ticket-form__actions">
                    <button
                        type="button"
                        className="button button-secondary"
                        onClick={onCancel}
                        disabled={isSubmitting}
                    >
                        Cancel
                    </button>

                    <button
                        type="submit"
                        className="button"
                        disabled={
                            isSubmitting ||
                            !workspaceSlug ||
                            !selectedCustomer
                        }
                    >
                        {isSubmitting
                            ? "Creating"
                            : "Create Ticket"}
                    </button>
                </div>
            </form>
        </section>
    );
}