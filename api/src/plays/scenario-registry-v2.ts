export interface ScenarioRegistrationV2 {
    currentVersion: string;
    versions: Readonly<Record<string, string>>;
    published: boolean;
}

export const scenarioRegistry: Record<string, ScenarioRegistrationV2> = {
    apartment_fire_01: {
        currentVersion: '1.3.0-content.4',
        versions: { '1.3.0-content.4': 'apartment_fire_01.json' },
        published: false,
    },
    blackout_resource_01: {
        currentVersion: '0.3.0-content.3',
        versions: { '0.3.0-content.3': 'blackout_resource_01.json' },
        published: false,
    },
    lost_hiking_01: {
        currentVersion: '0.3.0-content.3',
        versions: { '0.3.0-content.3': 'lost_hiking_01.json' },
        published: false,
    },
    basement_flood_01: {
        currentVersion: '0.3.0-content.3',
        versions: { '0.3.0-content.3': 'basement_flood_01.json' },
        published: false,
    },
    office_fire_01: {
        currentVersion: '0.6.4-v2-candidate.1',
        versions: { '0.6.4-v2-candidate.1': 'office_fire_01.json' },
        published: true,
    },
    absence_01: {
        currentVersion: '0.6.0',
        versions: {
            '0.6.0-candidate.8.1': 'absence_01.json',
            '0.6.0': 'versions/absence_01/0.6.0.json',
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
