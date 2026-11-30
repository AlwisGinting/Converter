const BUILT_IN_ALLOWED_EMAILS = new Set(["imamzhulkarnaen@nusa.id"]);

export function isAllowedEmail(email: string | null | undefined): boolean {
  const normalizedEmail = email?.trim().toLowerCase();
  if (!normalizedEmail) return false;

  const configuredEmails = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean);

  return (
    BUILT_IN_ALLOWED_EMAILS.has(normalizedEmail) ||
    configuredEmails.includes(normalizedEmail)
  );
}
