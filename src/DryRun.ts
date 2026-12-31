import * as core from '@actions/core';
import { isDeepStrictEqual } from 'util';

import { AzureAppService, WebsiteEnableSyncUpdateSiteKey } from 'azure-actions-appservice-rest/Arm/azure-app-service';
import { Utils } from './Utils';

// Predicts what AzureAppServiceUtility and AzureAppService (azure-actions-appservice-rest) would do.
// It does not call their update or patch methods, because those write to Azure and log values.
// src/Tests/dryRun.test.ts compares the predictions with the real library.

export type Change = 'add' | 'change' | 'remove' | 'unchanged';
export type SlotSetting = 'yes' | 'no' | 'would be marked' | 'cannot be marked';

export interface PreviewRow {
    name: string;
    change: Change;
    slotSetting?: SlotSetting;
}

export interface Preview {
    title: string;
    rows: PreviewRow[];
    notes: string[];
}

type Properties = { [key: string]: any };

function getOwn(properties: Properties, name: string) {
    return Object.prototype.hasOwnProperty.call(properties, name) ? properties[name] : undefined;
}

// Azure stores settings as text, so 1 and "1" end up the same.
function isSameValue(before: any, after: any): boolean {
    if (typeof before === 'object' || typeof after === 'object') {
        return isDeepStrictEqual(before, after);
    }
    return String(before) === String(after);
}

function getChange(before: any, after: any): Change {
    if (before === undefined) {
        return after === undefined ? 'unchanged' : 'add';
    }
    // An undefined value is left out of the full list that is sent, which removes the setting.
    if (after === undefined) {
        return 'remove';
    }
    return isSameValue(before, after) ? 'unchanged' : 'change';
}

function getSlotSetting(name: string, requested: boolean, slotNames: any[] | null | undefined): SlotSetting {
    if (slotNames && slotNames.includes(name)) {
        return 'yes'; // the library never removes this mark
    }
    if (!requested) {
        return 'no';
    }
    return slotNames ? 'would be marked' : 'cannot be marked';
}

function toRow(name: string, change: Change, slotSetting: SlotSetting): PreviewRow {
    const onlyMarked = change === 'unchanged' && slotSetting === 'would be marked';
    return { name, change: onlyMarked ? 'change' : change, slotSetting };
}

function getSlotNotes(rows: PreviewRow[]): string[] {
    return rows.some(row => row.slotSetting === 'cannot be marked')
        ? ['Azure returned no list of slot settings for this app. In that case a real run does not mark any setting as slot setting.']
        : [];
}

export function previewAppSettings(entries: any[] | null, current: Properties, slotNames: any[] | null | undefined): Preview {
    const requested = new Map<string, any>();
    const slotRequested = new Set<string>();
    for (const entry of entries || []) {
        requested.set(String(entry.name), entry.value);
        if (entry.slotSetting == true) { // same loose check as the library: "true" does not count
            slotRequested.add(String(entry.name));
        }
    }

    // Same loose check as the library. Without a difference it does not send the settings.
    const isSent = [...requested].some(([name, value]) => getOwn(current, name) != value);
    const notes: string[] = [];
    if (isSent) {
        // The library sets this one on every update, also when the input has another value for it.
        requested.set(WebsiteEnableSyncUpdateSiteKey, 'true');
        notes.push(`${WebsiteEnableSyncUpdateSiteKey} is always set by this action when it updates app settings.`);
    }

    const rows = [...requested].map(([name, value]) => toRow(
        name,
        isSent ? getChange(getOwn(current, name), value) : 'unchanged',
        getSlotSetting(name, slotRequested.has(name), slotNames)
    ));
    return { title: 'App settings', rows, notes: [...notes, ...getSlotNotes(rows)] };
}

export function previewConnectionStrings(entries: any[] | null, current: Properties, slotNames: any[] | null | undefined): Preview {
    const requested = new Map<string, any>();
    for (const entry of entries || []) {
        requested.set(String(entry.name), entry);
    }

    const rows = [...requested].map(([name, entry]) => {
        const before = getOwn(current, name);
        const isSame = !!before
            && isSameValue(before.value, entry.value)
            && String(before.type).toLowerCase() === String(entry.type || 'Custom').toLowerCase();
        return toRow(
            name,
            !before ? 'add' : isSame ? 'unchanged' : 'change',
            getSlotSetting(name, entry.slotSetting == true, slotNames)
        );
    });

    const notes = rows.length > 0 && rows.every(row => row.change === 'unchanged')
        ? ['A real run can still send the connection strings to Azure when nothing is different.']
        : [];
    return { title: 'Connection strings', rows, notes: [...notes, ...getSlotNotes(rows)] };
}

export function previewGeneralSettings(settings: Properties | null, current: Properties): Preview {
    // Azure ignores the casing of these names, and returns booleans where the input often has text.
    const currentByName = new Map(Object.entries(current).map(([name, value]) => [name.toLowerCase(), value]));

    const rows = Object.entries(settings || {}).map(([name, setting]): PreviewRow => {
        const before = currentByName.get(name.toLowerCase()) ?? undefined; // null means not set
        const after = Utils.unwrapValue(setting);
        if (before === undefined) {
            return { name, change: after === null ? 'unchanged' : 'add' };
        }
        const isSame = typeof before === 'boolean' && typeof after === 'string'
            ? String(before) === after.toLowerCase()
            : isSameValue(before, after);
        return { name, change: isSame ? 'unchanged' : 'change' };
    });

    const notes = rows.length > 0 ? ['A real run always sends all general settings from the input to Azure.'] : [];
    return { title: 'General settings', rows, notes };
}

// Settings that are undefined are not part of the preview.
export async function getPreviews(appService: AzureAppService, appSettings: any, connectionStrings: any, generalSettings: any): Promise<Preview[]> {
    const previews: Preview[] = [];
    if (appSettings !== undefined) {
        const current = await appService.getApplicationSettings();
        const slotNames = await appService.getSlotConfigurationNames();
        previews.push(previewAppSettings(appSettings, current.properties || {}, slotNames.properties?.appSettingNames));
    }
    if (connectionStrings !== undefined) {
        const current = await appService.getConnectionStrings();
        const slotNames = await appService.getSlotConfigurationNames();
        previews.push(previewConnectionStrings(connectionStrings, current.properties || {}, slotNames.properties?.connectionStringNames));
    }
    if (generalSettings !== undefined) {
        const current = await appService.getConfiguration();
        previews.push(previewGeneralSettings(generalSettings, current.properties || {}));
    }
    return previews;
}

// A line break in a name could start a workflow command in the log.
function toSingleLine(name: string): string {
    return name.replace(/[\x00-\x1f\x7f]+/g, ' ');
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function reportPreviews(previews: Preview[]): Promise<void> {
    const heading = 'Dry run: nothing was written to Azure';
    core.info(heading);
    core.summary.addHeading(heading, 2);

    for (const { title, rows, notes } of previews) {
        core.info(`${title}:`);
        core.summary.addHeading(title, 3);
        if (rows.length === 0) {
            core.info('  nothing to set');
            core.summary.addRaw('Nothing to set.', true);
        } else {
            const hasSlotSetting = rows.some(row => row.slotSetting !== undefined);
            for (const row of rows) {
                core.info(`  ${row.change.padEnd(9)} ${toSingleLine(row.name)}${hasSlotSetting ? ` (slot setting: ${row.slotSetting})` : ''}`);
            }
            core.summary.addTable([
                ['Name', 'Change', ...(hasSlotSetting ? ['Slot setting'] : [])].map(data => ({ data, header: true })),
                ...rows.map(row => [escapeHtml(toSingleLine(row.name)), row.change, ...(hasSlotSetting ? [row.slotSetting] : [])])
            ]);
        }
        for (const note of notes) {
            core.info(`  Note: ${note}`);
            core.summary.addRaw(`Note: ${note}`, true);
            core.summary.addEOL();
        }
    }

    try {
        await core.summary.write();
    }
    catch (error) {
        core.warning('Could not write the job summary. The preview is in the log.');
    }
}
