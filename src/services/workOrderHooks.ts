import { WorkOrder } from "@prisma/client";

/**
 * Integration hook invoked after a work order is signed off and marked COMPLETED.
 * Track C (Billing & Invoices) can register or extend logic here without
 * coupling WorkOrder sign-off to invoice generation.
 */
export async function onWorkOrderCompleted(workOrder: WorkOrder): Promise<void> {
  // Stub hook for Track C invoice service integration.
  void workOrder.id;
}
