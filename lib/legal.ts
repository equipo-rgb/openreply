/** Who answers for the data of the people who write, as whoever installs this has to state it. */
export function legalContact() {
  const read = (name: string) => process.env[name]?.trim() || null;
  const policy = read("LEGAL_POLICY_URL");
  return {
    owner: read("LEGAL_OWNER"),
    email: read("LEGAL_EMAIL"),
    policy: policy?.startsWith("https://") ? policy : null,
  };
}
