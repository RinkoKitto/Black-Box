"use client";

/* ── Avatar ── */
export function Avatar({
  src,
  name,
  size = "md",
}: {
  src?: string;
  name: string;
  size?: "sm" | "md" | "lg";
}) {
  const sizeMap = { sm: 28, md: 40, lg: 56 };
  const px = sizeMap[size];
  return (
    <div
      className="ui-avatar"
      style={{ width: px, height: px, fontSize: px * 0.4 }}
    >
      {src ? (
        <img src={src} alt={name} style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "inherit" }} />
      ) : (
        <span>{name.charAt(0).toUpperCase()}</span>
      )}
    </div>
  );
}
