import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { AuthorizerFactory } from 'azure-actions-webclient/AuthorizerFactory';
import { WebClient } from 'azure-actions-webclient/WebClient';
import { main } from '../main';
import { Utils } from '../Utils';

// These tests run the real library against an in-memory Azure, for the dry run and the real run.

jest.mock('azure-actions-webclient/AuthorizerFactory');

interface Site {
    appsettings: any;
    connectionstrings: any;
    web: any;
    slotConfigNames: any;
}

const SYNC = 'WEBSITE_ENABLE_SYNC_UPDATE_SITE';
const summaryFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dry-run-')), 'summary.md');
const originalEnv = { ...process.env };

let site: Site;
let writes: string[];
let output: string;

function newSite(): Site {
    return {
        appsettings: { SAME: 'secret-same', DIFFERENT: 'secret-old', STICKY: 'secret-sticky', NUMBER: '1', OTHER: 'secret-other' },
        connectionstrings: {
            ConnSame: { value: 'secret-conn-same', type: 'SQLAzure' },
            ConnDifferent: { value: 'secret-conn-old', type: 'MySql' },
            ConnType: { value: 'secret-conn-type', type: 'MySql' }
        },
        web: { alwaysOn: false, webSocketsEnabled: false, ftpsState: 'secret-ftps', nodeVersion: null, numberOfWorkers: 1 },
        slotConfigNames: { appSettingNames: ['STICKY'], connectionStringNames: [] }
    };
}

function fakeAzure(request: any) {
    const uri: string = request.uri.split('?')[0];
    const body = typeof request.body === 'string' && request.body ? JSON.parse(request.body) : undefined;
    const ok = (content: any) => ({ statusCode: 200, statusMessage: 'OK', headers: {}, body: content });

    if (uri.endsWith('/publishxml')) {
        return ok('<publishData><publishProfile publishMethod="MSDeploy" destinationAppUrl="http://my-app.test" /></publishData>');
    }
    if (request.uri.includes('/resources?')) {
        return ok({ value: [{ id: '/subscriptions/sub/resourceGroups/my-rg/providers/x', name: 'my-app', type: 'Microsoft.Web/Sites' }] });
    }

    const [, config, list] = /\/config\/(\w+)(\/list)?$/.exec(uri);
    // Copies, so changes the library makes in memory do not count as written.
    if (request.method === 'GET' || (request.method === 'POST' && list)) {
        return ok(JSON.parse(JSON.stringify({ properties: site[config] })));
    }
    writes.push(`${request.method} ${config}`);
    site[config] = request.method === 'PATCH' ? { ...site[config], ...body.properties } : body.properties;
    return ok(body);
}

async function run(inputs: { [name: string]: string }) {
    for (const name of Object.keys(process.env).filter(key => key.startsWith('INPUT_'))) {
        delete process.env[name];
    }
    const all = { 'app-name': 'my-app', 'mask-inputs': 'true', 'treat-empty-as-not-set': 'false', 'dry-run': 'false', ...inputs };
    for (const [name, value] of Object.entries(all)) {
        process.env[`INPUT_${name.toUpperCase()}`] = value;
    }
    writes = [];
    output = '';
    fs.writeFileSync(summaryFile, '');
    process.exitCode = 0;
    await main();
    const failed = process.exitCode !== 0;
    process.exitCode = 0;
    return { failed, summary: fs.readFileSync(summaryFile, 'utf8') };
}

// Everything that is printed, except the commands that tell the runner which values to mask.
function printed(): string {
    return output.split(/\r?\n/).filter(line => !line.startsWith('::add-mask::')).join('\n');
}

function previewed(): { [name: string]: string } {
    const rows = [...output.matchAll(/^ {2}(add|change|remove|unchanged) +(\S+)/gm)];
    return Object.fromEntries(rows.map(([, change, name]) => [name, change]));
}

beforeAll(async () => {
    // Importing main.ts starts a run without inputs, let that one finish first.
    await new Promise(resolve => setTimeout(resolve, 50));
});

beforeEach(() => {
    process.env.GITHUB_STEP_SUMMARY = summaryFile;
    delete process.env.GITHUB_OUTPUT;
    delete process.env.GITHUB_ENV;
    site = newSite();
    output = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((text: any) => { output += text; return true; });
    jest.spyOn(console, 'log').mockImplementation((...args) => { output += args.join(' ') + '\n'; });
    (AuthorizerFactory.getAuthorizer as jest.Mock).mockResolvedValue({
        subscriptionID: 'sub', baseUrl: 'https://azure.test/', getToken: async () => 'token'
    });
    jest.spyOn(WebClient.prototype, 'sendRequest').mockImplementation(async request => fakeAzure(request) as any);
});

afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
    process.exitCode = 0;
});

afterAll(() => fs.rmSync(path.dirname(summaryFile), { recursive: true, force: true }));

const appSettings = JSON.stringify([
    { name: 'SAME', value: 'secret-same' },
    { name: 'DIFFERENT', value: 'secret-new' },
    { name: 'NEW', value: 'secret-added', slotSetting: true },
    { name: 'STICKY', value: 'secret-sticky', slotSetting: false },
    { name: 'NUMBER', value: 1 }
]);
const connectionStrings = JSON.stringify([
    { name: 'ConnSame', value: 'secret-conn-same', type: 'SQLAzure', slotSetting: true },
    { name: 'ConnDifferent', value: 'secret-conn-new', type: 'MySql' },
    { name: 'ConnType', value: 'secret-conn-type', type: 'SQLAzure' },
    { name: 'ConnNew', value: 'secret-conn-added' }
]);
const generalSettings = JSON.stringify({
    alwaysOn: 'true', webSocketsEnabled: 'false', ftpsState: { value: 'secret-ftps' }, nodeVersion: 'secret-node', numberOfWorkers: 1
});
const allInputs = {
    'app-settings-json': appSettings, 'connection-strings-json': connectionStrings, 'general-settings-json': generalSettings
};

describe('dry run', () => {
    it('shows every change and writes nothing', async () => {
        const { failed, summary } = await run({ ...allInputs, 'dry-run': 'true' });

        expect(failed).toBe(false);
        expect(writes).toEqual([]);
        expect(site).toEqual(newSite());
        expect(previewed()).toEqual({
            SAME: 'unchanged', DIFFERENT: 'change', NEW: 'add', STICKY: 'unchanged', NUMBER: 'unchanged', [SYNC]: 'add',
            ConnSame: 'change', ConnDifferent: 'change', ConnType: 'change', ConnNew: 'add',
            alwaysOn: 'change', webSocketsEnabled: 'unchanged', ftpsState: 'unchanged', nodeVersion: 'add', numberOfWorkers: 'unchanged'
        });
        expect(output).toContain('NEW (slot setting: would be marked)');
        expect(output).toContain('STICKY (slot setting: yes)');
        expect(summary).toContain('<td>DIFFERENT</td><td>change</td><td>no</td>');
        expect(summary).toContain('<td>alwaysOn</td><td>change</td></tr>');
        expect(output).toContain('webapp-url::http://my-app.test');
    });

    it.each(['true', 'false'])('never shows a value, with mask-inputs %s', async maskInputs => {
        const { failed, summary } = await run({ ...allInputs, 'dry-run': 'true', 'mask-inputs': maskInputs });

        expect(failed).toBe(false);
        expect(printed()).toContain('DIFFERENT');
        expect(printed()).not.toContain('secret-');
        expect(summary).toContain('DIFFERENT');
        expect(summary).not.toContain('secret-');
    });

    it.each(['TRUE', ' true '])('accepts "%s"', async dryRun => {
        await run({ ...allInputs, 'dry-run': dryRun });
        expect(writes).toEqual([]);
        expect(output).toContain('Dry run');
    });

    it('fails without writing when dry-run is not true or false', async () => {
        const { failed } = await run({ ...allInputs, 'dry-run': 'yes' });
        expect(failed).toBe(true);
        expect(writes).toEqual([]);
        expect(output).toContain("The input 'dry-run' must be 'true' or 'false'.");
    });

    it.each(['', 'false'])('is off when dry-run is "%s"', async dryRun => {
        const { failed, summary } = await run({ ...allInputs, 'dry-run': dryRun });
        expect(failed).toBe(false);
        expect(writes).toEqual(['PUT appsettings', 'PUT slotConfigNames', 'PUT connectionstrings', 'PUT slotConfigNames', 'PATCH web']);
        expect(output).not.toContain('Dry run');
        expect(summary).toBe('');
    });

    it('keeps names from breaking the log and the summary', async () => {
        const { summary } = await run({
            'app-settings-json': JSON.stringify([{ name: 'A\n::error::<b>', value: 'x' }]), 'dry-run': 'true'
        });
        expect(output).toContain('A ::error::<b>');
        expect(output).not.toMatch(/^::error::/m);
        expect(summary).toContain('A ::error::&lt;b&gt;');
    });

    it('still shows the preview in the log without a job summary', async () => {
        delete process.env.GITHUB_STEP_SUMMARY;
        // The summary object remembers the file it used before.
        const core = require('@actions/core');
        jest.spyOn(core.summary, 'write').mockRejectedValue(new Error('no summary'));
        const { failed } = await run({ ...allInputs, 'dry-run': 'true' });
        core.summary.emptyBuffer();
        expect(failed).toBe(false);
        expect(previewed().DIFFERENT).toBe('change');
        expect(output).toContain('Could not write the job summary');
    });
});

describe('the preview matches what a real run does', () => {
    const cases: [string, { [name: string]: string }, (() => void)?][] = [
        ['all inputs', allInputs],
        ['app settings without a difference', { 'app-settings-json': '[{"name":"SAME","value":"secret-same"},{"name":"NUMBER","value":1}]' }],
        ['only a new slot setting', { 'app-settings-json': '[{"name":"SAME","value":"secret-same","slotSetting":true}]' }],
        ['slotSetting as text', { 'app-settings-json': '[{"name":"SAME","value":"secret-same","slotSetting":"true"}]' }],
        ['no list of slot settings', allInputs, () => { site.slotConfigNames = { appSettingNames: null, connectionStringNames: null }; }],
        ['the sync setting from the input', { 'app-settings-json': `[{"name":"${SYNC}","value":"false"}]` }, () => { site.appsettings[SYNC] = 'true'; }],
        ['an entry without a value', { 'app-settings-json': '[{"name":"SAME"},{"name":"NOT_THERE"}]' }],
        ['duplicate names', { 'app-settings-json': '[{"name":"SAME","value":"x","slotSetting":true},{"name":"SAME","value":"secret-same"}]' }],
        ['duplicate connection strings', { 'connection-strings-json': '[{"name":"ConnSame","value":"x","slotSetting":true},{"name":"ConnSame","value":"secret-conn-same","type":"SQLAzure"}]' }],
        ['empty values', {
            'app-settings-json': '[{"name":"SAME","value":""},{"name":"NEW","value":" "},{"name":"DIFFERENT","value":"y"}]',
            'connection-strings-json': '[{"name":"ConnSame","value":""}]',
            'general-settings-json': '{"ftpsState":"","alwaysOn":"true"}'
        }],
        ['empty values that are skipped', {
            'treat-empty-as-not-set': 'true',
            'app-settings-json': '[{"name":"SAME","value":""},{"name":"NEW","value":" "},{"name":"DIFFERENT","value":"y"}]',
            'connection-strings-json': '[{"name":"ConnSame","value":""}]',
            'general-settings-json': '{"ftpsState":"","nodeVersion":{"value":" "},"alwaysOn":"true"}'
        }],
        ['nothing to set', { 'app-settings-json': '[]', 'connection-strings-json': '{}', 'general-settings-json': '{}' }],
        ['null', { 'app-settings-json': 'null', 'connection-strings-json': 'null', 'general-settings-json': 'null' }]
    ];

    // Text, as Azure stores it. The mark as slot setting is part of the state.
    function flatten(state: Site) {
        const flat: { [name: string]: string } = {};
        const text = (value: any) => String(value ?? '<null>');
        for (const [name, value] of Object.entries(state.appsettings)) {
            flat[name] = `${text(value)}|${(state.slotConfigNames.appSettingNames || []).includes(name)}`;
        }
        for (const [name, value] of Object.entries<any>(state.connectionstrings)) {
            flat[name] = `${text(value.value)}|${value.type}|${(state.slotConfigNames.connectionStringNames || []).includes(name)}`;
        }
        for (const [name, value] of Object.entries(state.web)) {
            if (value !== null) flat[name] = text(value);
        }
        return flat;
    }

    // Without the default, Jest would pass its `done` callback as the third argument.
    it.each(cases.map(([name, inputs, arrange = () => {}]) => ({ name, inputs, arrange })))('$name', async ({ inputs, arrange }) => {
        arrange();
        const before = flatten(site);

        expect((await run({ ...inputs, 'dry-run': 'true' })).failed).toBe(false);
        expect(writes).toEqual([]);
        expect(flatten(site)).toEqual(before);
        const predicted = Object.fromEntries(Object.entries(previewed()).filter(([, change]) => change !== 'unchanged'));

        expect((await run(inputs)).failed).toBe(false);
        const after = flatten(site);
        const actual: { [name: string]: string } = {};
        for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
            if (before[name] === after[name]) continue;
            actual[name] = !(name in before) ? 'add' : !(name in after) ? 'remove' : 'change';
        }
        expect(predicted).toEqual(actual);
    });
});

describe('error messages', () => {
    const list = (json: string, mask = 'true', skipEmpty = 'false') => () => Utils.validateSettings(json, mask, skipEmpty, 'app-settings-json');
    const general = (json: string) => () => Utils.validateSettings(json, undefined, 'false', 'general-settings-json', 'object');

    it.each([
        ['broken JSON', list('[{"name":"A","value":"secret-1"'), /'app-settings-json' is not valid JSON.*Expected a JSON array/],
        ['text that is not JSON', list('secret-1'), /'app-settings-json' is not valid JSON/],
        ['broken general settings', general('{"a": secret-1}'), /'general-settings-json' is not valid JSON.*Expected a JSON object/],
        ['key-value pairs', list('{"A":"secret-1"}'), /'app-settings-json' is valid JSON but has the wrong shape.*Expected a JSON array.*got an object/],
        ['one entry without an array', list('{"name":"A","value":"secret-1"}'), /wrong shape.*got an object/],
        ['a string', list('"secret-1"'), /wrong shape.*got a string/],
        ['a number', list('12345'), /wrong shape.*got a number/],
        ['an entry that is text', list('[{"name":"A","value":"b"},"secret-1"]'), /Entry 2 of the input 'app-settings-json'.*got a string/],
        ['an entry that is null', list('[null]'), /Entry 1 of the input 'app-settings-json'.*got null/],
        ['an entry without a name', list('[{"value":"secret-1"}]'), /Entry 1 of 1 in the input 'app-settings-json' has no valid "name".*got nothing/],
        ['an entry with an empty name', list('[{"name":"","value":"secret-1"}]'), /no valid "name".*got an empty string/],
        ['a list as general settings', general('[{"name":"alwaysOn","value":"secret-1"}]'), /'general-settings-json' is valid JSON but has the wrong shape.*Expected a JSON object.*got an array/],
        ['text as general settings', general('"secret-1"'), /'general-settings-json' is valid JSON but has the wrong shape.*got a string/]
    ])('%s', (_, validate, message) => {
        expect(validate).toThrow(message);
        try { validate(); } catch (error) { expect(error.message).not.toMatch(/secret|12345/); }
    });

    it('gives the position of a JSON problem when it is known', () => {
        expect(list('[{"name":"A" "value":"secret-1"}]')).toThrow(/problem at position 13/);
    });

    it.each([
        ['an array', list('[{"name":"A","value":"b"}]'), [{ name: 'A', value: 'b' }]],
        ['an empty array', list('[]'), []],
        ['entries in an object', list('{"x":{"name":"A","value":"b"}}', 'false'), [{ name: 'A', value: 'b' }]],
        ['null', list('null', 'false'), null],
        ['a number as name', list('[{"name":1,"value":"b"}]'), [{ name: 1, value: 'b' }]],
        ['an empty entry that is skipped', list('[{"name":"","value":""}]', 'true', 'true'), []],
        ['general settings', general('{"alwaysOn":true,"rules":[{"a":1}],"x":null}'), { alwaysOn: true, rules: [{ a: 1 }], x: null }],
        ['general settings with a value object', general('{"alwaysOn":{"value":true}}'), { alwaysOn: { value: true } }],
        ['an empty array as general settings', general('[]'), []]
    ])('accepts %s', (_, validate, expected) => {
        expect(validate()).toEqual(expected);
    });

    it.each(['app-settings-json', 'connection-strings-json', 'general-settings-json'])('names %s in the error of a run', async name => {
        const { failed } = await run({ [name]: '"secret-1"' });
        expect(failed).toBe(true);
        expect(writes).toEqual([]);
        expect(output).toMatch(new RegExp(`::error::Error: The input '${name}' is valid JSON but has the wrong shape`));
        expect(output).not.toContain('secret-1');
    });
});
