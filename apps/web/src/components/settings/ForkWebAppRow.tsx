import { useGT } from "gt-react";
import { useState } from "react";

import { FORK_WEB_APP_DEFAULT, forkWebAppOrigin, useForkWebAppConfig } from "../../forkWebApp";
import { Input } from "../ui/input";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Fork: the web app shown on its own sidebar page (see forkWebApp.ts). */
export function ForkWebAppRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [config, setConfig] = useForkWebAppConfig();
  const [url, setUrl] = useState(config.url);
  const [name, setName] = useState(config.name);
  const invalid = url.trim() !== "" && forkWebAppOrigin(url) === null;
  const commit = () => {
    // An address still being typed keeps the saved one; the name saves either way.
    const next = { url: invalid ? config.url : url.trim(), name: name.trim() };
    if (next.url !== config.url || next.name !== config.name) setConfig(next);
  };
  return (
    <SettingsRow
      {...searchableSetting("setting-fork-web-app")}
      title={gt("Web app page")}
      description={gt(
        "A web page with its own sidebar button. It stays loaded, so it can show an unread count.",
      )}
      devicePreference
      resetAction={
        config.url !== "" || config.name !== "" ? (
          <SettingResetButton
            ariaLabel={gt("Remove the web app page")}
            onClick={() => {
              setUrl("");
              setName("");
              setConfig(FORK_WEB_APP_DEFAULT);
            }}
          />
        ) : null
      }
      control={
        <div className="flex w-full flex-col gap-2 sm:w-72">
          <Input
            aria-invalid={invalid || undefined}
            aria-label={gt("Web app address")}
            onBlur={commit}
            onChange={(event) => setUrl(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
            }}
            placeholder="https://"
            size="sm"
            spellCheck={false}
            type="url"
            value={url}
          />
          <Input
            aria-label={gt("Web app name")}
            onBlur={commit}
            onChange={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
            }}
            placeholder={gt("Name")}
            size="sm"
            value={name}
          />
        </div>
      }
    />
  );
}
