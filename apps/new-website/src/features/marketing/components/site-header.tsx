import { Logo } from "@/components/icons";
import { cn } from "@/lib/utils";
import { HeaderMenu } from "./header-menu";
import s from "./landing.module.css";

export function SiteHeader() {
  return (
    <header className={cn(s.bar, s.shell)}>
      <a href="#top" className={s.brand}>
        <Logo className={s.mark} gradientId="mp-logo-header" />
        MobPilot
      </a>
      <HeaderMenu>
        <a href="#workflow">Product</a>
        <a href="#workspace">Team workspace</a>
        <a href="#plans">Plans</a>
        <a className={s["nav-cta"]} href="#pilot">
          Plan a pilot <span aria-hidden="true">↗</span>
        </a>
      </HeaderMenu>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className={s.footer}>
      <div className={cn(s.shell, s["footer-inner"])}>
        <a className={s.brand} href="#top">
          <Logo className={s.mark} gradientId="mp-logo-footer" />
          MobPilot
        </a>
        <a className={s["footer-top"]} href="#top">
          Back to top ↑
        </a>
      </div>
    </footer>
  );
}
