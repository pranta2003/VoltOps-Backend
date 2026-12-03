import { WorkOrderStatus } from "@prisma/client";

const ALLOWED_TRANSITIONS: Record<WorkOrderStatus, WorkOrderStatus[]> = {
  [WorkOrderStatus.UNASSIGNED]: [
    WorkOrderStatus.ASSIGNED,
    WorkOrderStatus.CANCELLED,
  ],
  [WorkOrderStatus.ASSIGNED]: [
    WorkOrderStatus.TRAVELLING,
    WorkOrderStatus.UNASSIGNED,
    WorkOrderStatus.CANCELLED,
  ],
  [WorkOrderStatus.TRAVELLING]: [
    WorkOrderStatus.ON_SITE,
    WorkOrderStatus.CANCELLED,
  ],
  [WorkOrderStatus.ON_SITE]: [
    WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION,
  ],
  [WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION]: [
    WorkOrderStatus.COMPLETED,
  ],
  [WorkOrderStatus.COMPLETED]: [],
  [WorkOrderStatus.CANCELLED]: [],
};

export class InvalidWorkOrderTransitionError extends Error {
  status = 400;

  constructor(from: WorkOrderStatus, to: WorkOrderStatus) {
    super(`Invalid work order status transition from ${from} to ${to}.`);
    this.name = "InvalidWorkOrderTransitionError";
  }
}

export function isValidWorkOrderTransition(
  from: WorkOrderStatus,
  to: WorkOrderStatus
): boolean {
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  return allowed.includes(to);
}

export function assertValidWorkOrderTransition(
  from: WorkOrderStatus,
  to: WorkOrderStatus
): void {
  if (!isValidWorkOrderTransition(from, to)) {
    throw new InvalidWorkOrderTransitionError(from, to);
  }
}

export function getAllowedNextStatuses(from: WorkOrderStatus): WorkOrderStatus[] {
  return [...(ALLOWED_TRANSITIONS[from] ?? [])];
}
