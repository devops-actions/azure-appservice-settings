import * as core from '@actions/core';

// 'list': app settings and connection strings, an array of { name, value, ... } entries.
// 'object': general settings, an object of key-value pairs.
export type SettingsShape = 'list' | 'object';

const EXPECTED_SHAPE: Record<SettingsShape, string> = {
    list: 'a JSON array of objects that each have a "name" and a "value", like [{"name": "KEY", "value": "text"}]',
    object: 'a JSON object with key-value pairs, like {"alwaysOn": "true"}'
};

export class Utils {
    // Error messages must never contain (parts of) the input, because it can hold secrets.
    static validateSettings(customSettings: string, maskInputs?: string, treatEmptyAsNotSet?: string, inputName: string = 'settings', shape: SettingsShape = 'list') {
        let customParsedSettings = Utils.parseJson(customSettings, inputName, shape);

        if (customParsedSettings === null) {
            core.warning(`The input '${inputName}' is null, so there is nothing to set.`);
            return customParsedSettings;
        }

        customParsedSettings = Utils.checkShape(customParsedSettings, inputName, shape);

        if (maskInputs !== undefined && maskInputs !== "false") {
            Utils.maskValues(customParsedSettings);
        }
        if (treatEmptyAsNotSet === 'true') {
            customParsedSettings = Array.isArray(customParsedSettings)
                ? Utils.filterEmptyValues(customParsedSettings)
                : Utils.filterEmptyProperties(customParsedSettings);
        }
        if (shape === 'list') {
            Utils.checkNames(customParsedSettings, inputName);
        }
        return customParsedSettings;
    }

    static parseJson(content: string, inputName: string, shape: SettingsShape) {
        try {
            return JSON.parse(content);
        }
        catch (error) {
            // The message of JSON.parse can quote the input. Only take over the position at the end of it.
            const position = /at position \d+( \(line \d+ column \d+\))?$/.exec(error.message);
            throw new Error(`The input '${inputName}' is not valid JSON${position ? ` (problem ${position[0]})` : ''}. Expected ${EXPECTED_SHAPE[shape]}.`);
        }
    }

    static checkShape(content: any, inputName: string, shape: SettingsShape) {
        const wrongShape = () => new Error(`The input '${inputName}' is valid JSON but has the wrong shape. Expected ${EXPECTED_SHAPE[shape]}, but got ${Utils.describe(content)}.`);

        if (shape === 'object') {
            // An empty array has always been passed on, only reject arrays that hold something.
            if (typeof content !== 'object' || (Array.isArray(content) && content.length > 0)) {
                throw wrongShape();
            }
            return content;
        }

        if (Array.isArray(content)) {
            content.forEach((entry, index) => {
                if (!Utils.isObject(entry)) {
                    throw new Error(`Entry ${index + 1} of the input '${inputName}' has the wrong shape. Expected an object with a "name" and a "value", but got ${Utils.describe(entry)}.`);
                }
            });
            return content;
        }

        // An object that holds the entries, like {"0": {"name": ..., "value": ...}}, works as well.
        if (Utils.isObject(content) && Object.values(content).every(Utils.isObject)) {
            return Object.values(content);
        }
        throw wrongShape();
    }

    static checkNames(entries: any[], inputName: string) {
        entries.forEach((entry, index) => {
            const isName = (typeof entry.name === 'string' && entry.name !== '') || typeof entry.name === 'number';
            if (!isName) {
                throw new Error(`Entry ${index + 1} of ${entries.length} in the input '${inputName}' has no valid "name". Expected a text that is not empty, but got ${Utils.describe(entry.name)}.`);
            }
        });
    }

    static isObject(value: any): boolean {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    static describe(value: any): string {
        if (value === undefined) return 'nothing';
        if (value === null) return 'null';
        if (value === '') return 'an empty string';
        if (Array.isArray(value)) return 'an array';
        return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
    }

    static maskValues(jsonContent: any) {
        for(let i = 0; i< Object.keys(jsonContent).length; i++) {
            core.setSecret(jsonContent[i].value);
        }
    }

    static filterEmptyValues(jsonContent: any[]) {
        return jsonContent.filter(item => {
            const value = item.value;
            if (value === null || value === undefined || String(value).trim() === '') {
                core.info(`Skipping setting '${item.name}' because its value is empty or blank.`);
                return false;
            }
            return true;
        });
    }

    // Same as filterEmptyValues, for general settings. An empty array is kept: it is a real value there.
    static filterEmptyProperties(jsonContent: any) {
        return Object.fromEntries(Object.entries(jsonContent).filter(([name, setting]) => {
            const value = Utils.unwrapValue(setting);
            if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
                core.info(`Skipping setting '${name}' because its value is empty or blank.`);
                return false;
            }
            return true;
        }));
    }

    // General settings can be given as {"key": "value"} and as {"key": {"value": "value"}}.
    static unwrapValue(setting: any) {
        return !!setting && setting.value !== undefined ? setting.value : setting;
    }

    // Fails on anything unexpected, so that a typo never turns a dry run into a real one.
    static parseDryRun(input: string): boolean {
        const value = (input || '').trim().toLowerCase();
        if (value === '' || value === 'false') return false;
        if (value === 'true') return true;
        throw new Error(`The input 'dry-run' must be 'true' or 'false'.`);
    }
}
