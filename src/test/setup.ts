// Global test setup for every test file, which
// inherits these; don't re-declare them per file.
import { vi } from "vitest";

// `server-only` throws outside a React Server Component build; under Vitest
// every module is plain Node, so it's a no-op here.
vi.mock("server-only", () => ({}));
