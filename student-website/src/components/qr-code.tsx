import QRCode from "qrcode";

/** A QR code drawn on the server as an inline SVG, so there is nothing to load on the phone. */
export async function QrCode({ value, label, size = 176 }: { value: string; label: string; size?: number }) {
  const svg = await QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#3C315B", light: "#FFFFFF" } });
  return (
    <div
      role="img"
      aria-label={label}
      className="overflow-hidden rounded-2xl bg-white p-2 [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
