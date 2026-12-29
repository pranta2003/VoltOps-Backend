import { WorkOrder } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ensureWorkOrderInvoice } from "./billingService";

/**
 * Integration hook invoked after a work order is signed off and marked COMPLETED.
 * Ensures an itemized invoice exists idempotently for billable work orders
 * (Pay-As-You-Go visit fee and/or approved extra parts).
 */
export async function onWorkOrderCompleted(workOrder: WorkOrder): Promise<void> {
  try {
    await ensureWorkOrderInvoice(prisma, workOrder);
  } catch (err) {
    console.error(
      `[workOrderHooks] Failed to auto-generate invoice for workOrder ${workOrder.id}:`,
      err
    );
  }
}
