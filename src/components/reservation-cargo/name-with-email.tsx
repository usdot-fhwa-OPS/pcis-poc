// A person's name with their email in grey underneath, as in the reservation tables.
export function NameWithEmail({ name, email }: { name?: string | null; email?: string | null }) {
  return (
    <div>
      <p>{name || "—"}</p>
      {email && <p className="text-xs text-gray-500 break-all">{email}</p>}
    </div>
  );
}
