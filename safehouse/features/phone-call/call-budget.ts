// One budget per mounted call. Count attempts before requesting the model.
export class CallBudget {
    private automatic = 0;
    private consecutive = 0;
    private failures = 0;
    private automaticRequests = 0;

    // A video turn can fall back to a second, text-only model request.
    reserveRequest(trigger: "greeting" | "user" | "silence") {
        if (trigger === "user") return true;
        if (this.automaticRequests >= 30) return false;
        this.automaticRequests++;
        return true;
    }

    get paused() {
        return this.automaticRequests >= 30 || this.automatic >= 30 || this.consecutive >= 5 || this.failures >= 3;
    }

    begin(trigger: "greeting" | "user" | "silence") {
        if (trigger === "user") {
            this.consecutive = 0;
            return true;
        }
        if (this.paused) return false;
        this.automatic++;
        if (trigger === "silence") this.consecutive++;
        return true;
    }

    finish(success: boolean) {
        this.failures = success ? 0 : this.failures + 1;
    }
}
