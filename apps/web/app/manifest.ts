import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Krikbuzz Live", short_name: "Krikbuzz", description: "Live cricket match centre",
    start_url: "/", scope: "/", display: "standalone", background_color: "#102c30", theme_color: "#102c30",
    icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
  };
}
