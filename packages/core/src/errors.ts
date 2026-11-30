export class GuardError extends Error {
    override name = "GuardError";
}

export class ConfigParseError extends GuardError {
    override name = "ConfigParseError";
}

export class PolicyError extends GuardError {
    override name = "PolicyError";
}

export class ReportError extends GuardError {
    override name = "ReportError";
}
