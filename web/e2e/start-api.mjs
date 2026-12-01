// T44: the API for the end-to-end suite (Playwright's webServer). Drops and migrates the booking_e2e database in
// docker-compose.yml's MySQL, builds the API and runs it on its own port with that database and high auth rate limits
// (the suite logs in many times from one address). Needs Docker running (docker compose up -d --wait).
import { execSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const API_PORT = 5207;
const DB = "booking_e2e";
const CONNECTION = `Server=localhost;Port=3307;Database=${DB};User ID=root;Password=localdev;`;

const repo = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const project = path.join(repo, "src", "BookingPlatform.Api");
const bin = path.join(project, "bin", "Debug", "net10.0");
const run = (command) => execSync(command, { cwd: repo, stdio: "inherit" });

run(`docker compose exec -T mysql mysql -uroot -plocaldev -e "DROP DATABASE IF EXISTS ${DB}"`);
run(`dotnet build "${project}" -v q --nologo`);
run("dotnet tool restore");
run(`dotnet tool run dotnet-ef database update --project "${project}" --no-build --connection "${CONNECTION}"`);

// Started from bin/, so the content root finds appsettings.Development.json (docs: dev gotchas).
const api = spawn("dotnet", ["BookingPlatform.Api.dll"], {
  cwd: bin,
  stdio: "inherit",
  env: {
    ...process.env,
    ASPNETCORE_ENVIRONMENT: "Development",
    ASPNETCORE_URLS: `http://localhost:${API_PORT}`,
    ConnectionStrings__BookingDb: CONNECTION,
    RateLimiting__Auth__PermitLimit: "100000",
    RateLimiting__Refresh__PermitLimit: "100000",
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => api.kill());
api.on("exit", (code) => process.exit(code ?? 0));
