export class ScenarioNotFoundError extends Error {
    constructor(scenarioId: string) {
        super(`존재하지 않는 시나리오입니다: ${scenarioId}`);
        this.name = 'ScenarioNotFoundError';
    }
}
