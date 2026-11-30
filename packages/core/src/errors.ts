export class GuardError extends Error {
    override name = "GuardError";
}

export class ConfigParseError extends GuardError {
    override name = "ConfigParseError";
}

// The file parsed fine but holds no MCP servers, e.g. a settings.json that never
// configured any. Callers scanning optional locations can skip it.
export class NoServersError extends ConfigParseError {
    override name = "NoServersError";
}

export class PolicyError extends GuardError {
    override name = "PolicyError";
}

export class ReportError extends GuardError {
    override name = "ReportError";
}
