export function isAllowedEmail(email: string | null | undefined): boolean {
  const configuredEmails = process.env.ALLOWED_EMAILS ?? "";
  if (!configuredEmails.trim()) return true;

  const allowedEmails = configuredEmails
    .split(",")
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean);

  return Boolean(email && allowedEmails.includes(email.trim().toLowerCase()));
}
