
import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import Customer from "../../src/models/Customer.js";
import Ticket from "../../src/models/Ticket.js";

import {
    initializeModels,
} from "../../src/models/index.js";

import {
    listTickets,
    getTicketById,
} from "../../src/services/ticket.service.js";

import {
    withIsolatedDatabase,
} from "../helpers/withIsolatedDatabase.js";

test(
    "ticket queue customer summaries remain tenant-isolated",
    async () => {
        await withIsolatedDatabase(async () => {
            await initializeModels();

            const workspaceA =
                new mongoose.Types.ObjectId();

            const workspaceB =
                new mongoose.Types.ObjectId();

            const actorUserId =
                new mongoose.Types.ObjectId();

            const customerA = await Customer.create({
                workspace: workspaceA,
                name: "Alice Customer",
                email: "alice@test.example",
                createdBy: actorUserId,
            });

            const customerB = await Customer.create({
                workspace: workspaceB,
                name: "Bob Customer",
                email: "bob@test.example",
                createdBy: actorUserId,
            });

            const ticketA = await Ticket.create({
                workspace: workspaceA,
                ticketNumber: 1,
                customer: customerA._id,
                subject: "Workspace A support request",
                description: "Customer A needs support",
                createdBy: actorUserId,
            });

            const ticketB = await Ticket.create({
                workspace: workspaceB,
                ticketNumber: 1,
                customer: customerB._id,
                subject: "Workspace B support request",
                description: "Customer B needs support",
                createdBy: actorUserId,
            });

            // Deliberately inconsistent reference:
            // Workspace A ticket references Workspace B customer.
            // This must not expose Customer B's information.
            const mismatchedTicket = await Ticket.create({
                workspace: workspaceA,
                ticketNumber: 2,
                customer: customerB._id,
                subject: "Cross-workspace reference test",
                description: "Isolation regression fixture",
                createdBy: actorUserId,
            });

            const resultA = await listTickets({
                workspaceId: workspaceA.toString(),
                actorUserId: actorUserId.toString(),
                query: {
                    view: "all",
                },
            });

            assert.equal(
                resultA.pagination.totalTickets,
                2
            );

            const listedTicketA =
                resultA.tickets.find(
                    (ticket) =>
                        String(ticket._id) ===
                        String(ticketA._id)
                );

            assert.ok(listedTicketA);

            // Existing customer field stays as an ID.
            assert.equal(
                String(listedTicketA.customer),
                String(customerA._id)
            );

            assert.deepEqual(
                listedTicketA.customerSummary,
                {
                    name: "Alice Customer",
                    email: "alice@test.example",
                }
            );

            // Workspace B's ticket is not listed in A.
            assert.equal(
                resultA.tickets.some(
                    (ticket) =>
                        String(ticket._id) ===
                        String(ticketB._id)
                ),
                false
            );

            const mismatchedResult =
                resultA.tickets.find(
                    (ticket) =>
                        String(ticket._id) ===
                        String(mismatchedTicket._id)
                );

            assert.ok(mismatchedResult);

            // Never enrich a ticket with a foreign
            // workspace's customer details.
            assert.equal(
                mismatchedResult.customerSummary,
                null
            );

            // Verify normal ticket detail population.
            const ticketDetailsA = await getTicketById({
                workspaceId: workspaceA.toString(),
                ticketId: ticketA._id.toString(),
            });

            assert.equal(
                ticketDetailsA.customer.name,
                "Alice Customer"
            );

            assert.equal(
                ticketDetailsA.customer.email,
                "alice@test.example"
            );

            // Verify ticket details cannot expore
            // foreign-workspace customer information.
            const mismatchedDetails = await getTicketById({
                workspaceId: workspaceA.toString(),
                ticketId: mismatchedTicket._id.toString(),
            });

            assert.equal(
                mismatchedDetails.customer,
                null,
                "Ticket details must not expose foreign customers"
            );

            const resultB = await listTickets({
                workspaceId: workspaceB.toString(),
                actorUserId: actorUserId.toString(),
                query: {
                    view: "all",
                },
            });

            assert.equal(
                resultB.pagination.totalTickets,
                1
            );

            assert.equal(
                String(resultB.tickets[0]._id),
                String(ticketB._id)
            );

            assert.deepEqual(
                resultB.tickets[0].customerSummary,
                {
                    name: "Bob Customer",
                    email: "bob@test.example",
                }
            );
        });
    }
);
