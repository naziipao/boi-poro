/** Small tag shown beside the logo whenever the admin tools are in use. */
export function AdminBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wider ${className}`}
      style={{
        color: "var(--accent)",
        borderColor: "color-mix(in srgb, var(--accent) 40%, transparent)",
        backgroundColor: "color-mix(in srgb, var(--accent) 10%, transparent)",
      }}
    >
      <span className="sm:hidden">Admin</span>
      <span className="hidden sm:inline">For admin</span>
    </span>
  );
}
