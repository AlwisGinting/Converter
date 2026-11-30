export type UserRole = "admin" | "user";
export type AccountStatus = "approved" | "pending" | "rejected";

export interface AccountAccess {
  role: UserRole;
  status: AccountStatus;
}

const ADMIN_EMAILS = new Set([
  "alwisginting@gmail.com",
  "desiyenipardede@gmail.com",
]);

export function isAdminEmail(email: string | null | undefined): boolean {
  return ADMIN_EMAILS.has(email?.trim().toLowerCase() ?? "");
}

export function getAccountAccess(
  email: string | null | undefined,
  appMetadata: Record<string, unknown> | null | undefined,
): AccountAccess {
  if (isAdminEmail(email)) return { role: "admin", status: "approved" };

  const status =
    appMetadata?.role === "user" &&
    (appMetadata.status === "approved" ||
      appMetadata.status === "pending" ||
      appMetadata.status === "rejected")
      ? appMetadata.status
      : "pending";

  return { role: "user", status };
}
