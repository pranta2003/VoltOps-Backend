export type AgentRole = "GUEST" | "CUSTOMER" | "TECHNICIAN" | "DISPATCHER" | "ADMIN";

export type ToolName =
  | "getMySubscription"
  | "getMyRecentRequests"
  | "getWorkOrderStatus"
  | "getDispatcherQueueSummary";

const ROLE_TOOL_ALLOWLIST: Record<AgentRole, ToolName[]> = {
  GUEST: [],
  CUSTOMER: ["getMySubscription", "getMyRecentRequests", "getWorkOrderStatus"],
  TECHNICIAN: ["getWorkOrderStatus"],
  DISPATCHER: ["getWorkOrderStatus", "getDispatcherQueueSummary"],
  ADMIN: ["getWorkOrderStatus", "getDispatcherQueueSummary"],
};

export function normalizeRole(role?: string | null): AgentRole {
  if (!role) return "GUEST";
  const upper = role.toUpperCase();
  if (
    upper === "CUSTOMER" ||
    upper === "TECHNICIAN" ||
    upper === "DISPATCHER" ||
    upper === "ADMIN"
  ) {
    return upper;
  }
  return "GUEST";
}

export function getAllowedToolsForRole(role: AgentRole): ToolName[] {
  return ROLE_TOOL_ALLOWLIST[role] ?? [];
}

export function canInvokeTool(role: AgentRole, tool: ToolName): boolean {
  return getAllowedToolsForRole(role).includes(tool);
}
