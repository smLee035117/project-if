export interface ScenarioRegistrationV2 {
    currentVersion: string;
    versions: Readonly<Record<string, string>>;
    published: boolean;
}

export const scenarioRegistry: Record<string, ScenarioRegistrationV2> = {
    office_fire_01: {
        currentVersion: '0.6.4-v2-candidate.1',
        versions: { '0.6.4-v2-candidate.1': 'office_fire_01.json' },
        published: true,
    },
    absence_01: {
        currentVersion: '0.7.3',
        versions: {
            '0.6.0-candidate.8.1': 'absence_01.json',
            '0.6.0': 'versions/absence_01/0.6.0.json',
            '0.7.1': 'versions/absence_01/0.7.1.json',
            '0.7.2': 'versions/absence_01/0.7.2.json',
            '0.7.3': 'versions/absence_01/0.7.3.json',
        },
        published: true,
    },
};


export function isScenarioPublishedV2(
    scenarioId: string,
): boolean {

    const isRegistered = Object.hasOwn(scenarioRegistry, scenarioId);

    if (isRegistered) {
        return scenarioRegistry[scenarioId]?.published ?? false;
    }

    return false;

}
