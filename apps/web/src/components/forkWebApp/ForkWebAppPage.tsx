import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { isElectron } from "~/env";
import { forkWebAppOrigin, setForkWebAppSlot, useForkWebAppConfig } from "../../forkWebApp";
import { SidebarInset, useSidebar } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

/** Fork: the slot ForkWebAppFrame covers; the iframe itself lives in the app shell. */
export function ForkWebAppPage() {
  const gt = useGT();
  const { open, isMobile, showSidebarTrigger } = useSidebar();
  const reserveControls = (isMobile || !open) && (isElectron || showSidebarTrigger);
  const [config] = useForkWebAppConfig();
  const configured = forkWebAppOrigin(config.url) !== null;
  const slotRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this page's slot element with the shell's iframe until unmount
  useEffect(() => {
    if (!configured) return;
    setForkWebAppSlot(slotRef.current);
    return () => setForkWebAppSlot(null);
  }, [configured]);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      {!configured || reserveControls ? (
        <WorkspacePageHeader electron={isElectron} className={configured ? undefined : "border-b"}>
          {!configured && (
            <h1 className="truncate text-sm font-medium">{config.name.trim() || gt`Web app`}</h1>
          )}
        </WorkspacePageHeader>
      ) : null}
      {configured ? (
        <div className="min-h-0 flex-1" ref={slotRef} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
          <p>
            <T>
              Set the page's address in{" "}
              <Link className="text-foreground underline" to="/settings/labs">
                Settings → Labs
              </Link>
              .
            </T>
          </p>
        </div>
      )}
    </SidebarInset>
  );
}
