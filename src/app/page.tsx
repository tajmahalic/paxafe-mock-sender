import { cookies } from "next/headers";

import { missingConfig, readConfig } from "@/lib/server/config";
import { availableProfiles } from "@/lib/server/profiles";
import { loadSamples } from "@/lib/server/sampleFile";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/server/session";

import LoginForm from "./components/LoginForm";
import SenderApp from "./components/SenderApp";

export const dynamic = "force-dynamic";

export default async function Home() {
  const config = readConfig();
  const missing = missingConfig(config);

  if (missing.length > 0) {
    return (
      <main className="narrow">
        <h1>Mock Tive Sender</h1>
        <p>The sender is not configured. Set these environment variables on the server:</p>
        <ul>
          {missing.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
        <p>See <code>.env.example</code> and the README.</p>
      </main>
    );
  }

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!verifySessionToken(token, config.sessionSecret!)) {
    return (
      <main className="narrow">
        <h1>Mock Tive Sender</h1>
        <LoginForm />
      </main>
    );
  }

  // Only labels, availability flags and the public sample payloads reach the browser.
  return <SenderApp samples={loadSamples()} profiles={availableProfiles(config)} apiHost={new URL(config.apiUrl!).host} />;
}
