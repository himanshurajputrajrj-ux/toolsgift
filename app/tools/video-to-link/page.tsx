
import type { Metadata } from "next";
import VideoToLink from "@/app/components/VideoToLink";
import RelatedTools from "@/app/components/RelatedTools";

export const metadata: Metadata = {
  title: "Create Shareable Video Links Online",
  description:
    "Upload a video up to 500 MB and create a shareable link with an adjustable expiry time using ToolsGift's free online video sharing tool.",
  alternates: {
    canonical: "/tools/video-to-link",
  },
  openGraph: {
    title: "Video to Link Converter Online | ToolsGift",
    description:
      "Create shareable links for video files with adjustable expiry options using ToolsGift.",
    url: "/tools/video-to-link",
    type: "website",
  },
};

export default function VideoToLinkPage() {
  return (
    <main>
      <VideoToLink />
      <RelatedTools
        tools={[
          { name: "QR Code Generator", href: "/tools/qr-code-generator" },
        ]}
      />
    </main>
  );
}
