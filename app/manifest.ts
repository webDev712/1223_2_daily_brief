import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
    return {
        id: "/daily-brief",
        start_url: "/daily-brief",
        name: "Daily Brief",
        short_name: "Daily Brief",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#4361ee",
        icons: [{ src: "/brief_2.svg", sizes: "any", type: "image/svg+xml" }]
    };
}
