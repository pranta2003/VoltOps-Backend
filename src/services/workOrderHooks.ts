import { InvoiceStatus, WorkOrder } from "@prisma/client";
import { generateInvoiceForWorkOrder } from "./billingService";

/**
 * Integration hook invoked after a work order is signed off and marked COMPLETED.
 * Automatically triggers idempotent invoice generation in BDT (+ 5% VAT).
 */
export async function onWorkOrderCompleted(workOrder: WorkOrder): Promise<void> {
  try {
    await generateInvoiceForWorkOrder(workOrder.id, undefined, {
      idempotent: true,
      status: InvoiceStatus.ISSUED,
      actorId: workOrder.dispatcherSignedOffBy ?? "SYSTEM",
      actorName: "Dispatcher Sign-Off",
    });
  } catch (err) {
    console.error(
      `[workOrderHooks] Failed to auto-generate invoice for workOrder ${workOrder.id}:`,
      err
    );
  }
}
