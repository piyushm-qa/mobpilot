import { AntdProvider } from "@/components/client/antd-provider";
// antd's component CSS, generated from the theme at build time (scripts/extract-antd-css.mts),
// then our few overrides on top.
import "@/styles/antd.generated.css";
import "@/styles/antd-overrides.css";

/**
 * The Ant Design area: sign-up, sign-in, password reset and the account page. One provider for
 * both route groups, so moving from sign-in to the account page keeps it mounted. The landing page
 * is outside this group and ships no antd JavaScript.
 */
export default function AntdLayout({ children }: { children: React.ReactNode }) {
  return <AntdProvider>{children}</AntdProvider>;
}
