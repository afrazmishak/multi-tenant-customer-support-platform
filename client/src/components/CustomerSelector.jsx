import { useEffect, useState } from "react";

import {
    getWorkspaceCustomerRequest,
} from "../api/customerApi.js";

import useDebouncedValue from "../hooks/useDebouncedValue.js";

import "./CustomerSelector.css";

export default function CustomerSelector({
    workspaceSlug,
    value = null,
    onChange,
    disabled = false,
}) {
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);

    const debouncedSearch = useDebouncedValue(search, 400);

    const requestKey = JSON.stringify([
        workspaceSlug,
        debouncedSearch,
        page,
    ]);

    const [result, setResult] = useState({
        requestKey: null,
        customers: [],
        pagination: null,
        error: null,
    });

    useEffect(() => {
        if (!workspaceSlug) return;

        const controller = new AbortController();

        getWorkspaceCustomerRequest(workspaceSlug, {
            search: debouncedSearch,
            page,
            signal: controller.signal,
        })
            .then((data) => {
                if (controller.signal.aborted) return;

                setResult({
                    requestKey,
                    customers: data.customers,
                    pagination: data.pagination,
                    error: null,
                });
            })
            .catch((error) => {
                if (controller.signal.aborted) return;

                setResult({
                    requestKey,
                    customers: [],
                    pagination: null,
                    error: error.message,
                });
            });

        return () => {
            controller.abort();
        };
    }, [
        workspaceSlug,
        debouncedSearch,
        page,
        requestKey,
    ]);
    
    const loading =
        Boolean(workspaceSlug) &&
        result.requestKey !== requestKey;

    const customers = loading ? [] : result.customers;
    const pagination = loading ? null : result.pagination;
    const error = loading ? null : result.error;

    function handleSearchChange(event) {
        setSearch(event.target.value);
        setPage(1);
    }

    return (
        <div className="customer-selector">
            <label htmlFor="customer-search">
                Customer
            </label>

            {value && (
                <div className="customer-selector__selected">
                    <div>
                        <strong>{value.name}</strong>
                        {value.email && (
                            <p>{value.email}</p>
                        )}
                    </div>

                    <button 
                        type="button"
                        disabled={disabled}
                        onClick={() => onChange(null)}
                    >
                        Remove
                    </button>
                </div>
            )}

            <input 
                id="customer-search"
                type="search"
                placeholder="Search customers..."
                value={search}
                onChange={handleSearchChange}
                disabled={disabled || !workspaceSlug}
                autoComplete="off"
            />

            {!workspaceSlug ? (
                <p>Select a workspace first.</p>
            ) : loading ? (
                <p role="status">Loading customers...</p>
            ) : error ? (
                <p role="alert">{error}</p>
            ) : customers.length === 0 ? (
                <p>No customers found.</p>
            ) : (
                <ul className="customer-selector__results">
                    {customers.map((customer) => (
                        <li key={customer._id}>
                            <button 
                                type="button"
                                disabled={disabled}
                                aria-pressed={
                                    value?._id === customer._id
                                }
                                className={
                                    value?._id === customer._id
                                        ? "customer-selector__option selected"
                                        : "customer-selector__option"
                                }
                                onClick={() => onChange(customer)}
                            >
                                <strong>{customer.name}</strong>
                                {customer.email && (
                                    <span>{customer.email}</span>
                                )}
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {!loading && !error && pagination && (
                <div className="customer-selector__pagination">
                    <button 
                        type="button"
                        disabled={
                            disabled ||
                            pagination.hasPreviousPage
                        }
                        onClick={() =>
                            setPage((current) =>
                                Math.max(1, current - 1)
                            )
                        }
                    >
                        Previous
                    </button>

                    <span>
                        Page {pagination.page} of {" "}
                        {Math.max(1, pagination.totalPages)}
                    </span>

                    <button
                        type="button"
                        disabled={
                            disabled ||
                            !pagination.hasNextPage
                        }
                        onClick={() =>
                            setPage((current) => current + 1)
                        }
                    >
                        Next
                    </button>
                </div>
            )}
        </div>
    );
}