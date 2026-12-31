import * as core from '@actions/core';
import * as crypto from "crypto";

import { Utils } from  "./Utils";
import { getPreviews, reportPreviews } from "./DryRun";
import { AzureAppService } from 'azure-actions-appservice-rest/Arm/azure-app-service';
import { AzureAppServiceUtility } from 'azure-actions-appservice-rest/Utilities/AzureAppServiceUtility';
import { AzureResourceFilterUtility } from 'azure-actions-appservice-rest/Utilities/AzureResourceFilterUtility';
import { IAuthorizer } from 'azure-actions-webclient/Authorizer/IAuthorizer'
import { AuthorizerFactory } from 'azure-actions-webclient/AuthorizerFactory';

var prefix = !!process.env.AZURE_HTTP_USER_AGENT ? `${process.env.AZURE_HTTP_USER_AGENT}` : "";

export async function main() {

    try {
		// Set user agent variable
        let usrAgentRepo = crypto.createHash('sha256').update(`${process.env.GITHUB_REPOSITORY}`).digest('hex');
        let actionName = 'AzureAppServiceSettings';
        let userAgentString = (!!prefix ? `${prefix}+` : '') + `GITHUBACTIONS_${actionName}_${usrAgentRepo}`;
        core.exportVariable('AZURE_HTTP_USER_AGENT', userAgentString);
		
        let webAppName: string = core.getInput('app-name', {required: true});
        let slotName: string = core.getInput('slot-name', {required: false});
        let AppSettings: string = core.getInput('app-settings-json', {required: false});
        let ConnectionStrings: string = core.getInput('connection-strings-json', {required: false});
        let ConfigurationSettings: string = core.getInput('general-settings-json', {required: false});
        const maskInputs: string = core.getInput('mask-inputs', { required: false }).toLowerCase();
        const treatEmptyAsNotSet: string = core.getInput('treat-empty-as-not-set', { required: false });
        const dryRun: boolean = Utils.parseDryRun(core.getInput('dry-run', { required: false }));
        let applicationURL: string;

        const parseAppSettings = () => Utils.validateSettings(AppSettings, maskInputs, treatEmptyAsNotSet, 'app-settings-json');
        const parseConnectionStrings = () => Utils.validateSettings(ConnectionStrings, maskInputs, treatEmptyAsNotSet, 'connection-strings-json');
        const parseConfigurationSettings = () => Utils.validateSettings(ConfigurationSettings, undefined, treatEmptyAsNotSet, 'general-settings-json', 'object');

        if(!AppSettings && !ConnectionStrings && !ConfigurationSettings) {
            throw Error('App Service Settings is not enabled. Please provide one of the following : App Settings or General Settings or Connection Strings.');
        }

        // Validating parsed inputs
        let endpoint: IAuthorizer = await AuthorizerFactory.getAuthorizer();
        console.log("Got service connection details for Azure App Service: " + webAppName);

		let appDetails = await AzureResourceFilterUtility.getAppDetails(endpoint, webAppName);
        let resourceGroupName = appDetails["resourceGroupName"];
		console.log("Resource Group : "+ resourceGroupName);

        let appService: AzureAppService = new AzureAppService(endpoint, resourceGroupName, webAppName, slotName);
        let appServiceUtility: AzureAppServiceUtility = new AzureAppServiceUtility(appService);

        if(dryRun) {
            const previews = await getPreviews(
                appService,
                AppSettings ? parseAppSettings() : undefined,
                ConnectionStrings ? parseConnectionStrings() : undefined,
                ConfigurationSettings ? parseConfigurationSettings() : undefined
            );
            await reportPreviews(previews);
        }
        else {
            if(AppSettings) {
                await appServiceUtility.updateAndMonitorAppSettings(parseAppSettings(), null);
            }

            if(ConnectionStrings) {
                await appServiceUtility.updateConnectionStrings(parseConnectionStrings());
            }

            if(ConfigurationSettings) {
                await appServiceUtility.updateConfigurationSettings(parseConfigurationSettings());
            }
        }

        applicationURL = await appServiceUtility.getApplicationURL();
        core.setOutput('webapp-url', applicationURL);
    }
    catch(error) {
        console.log(JSON.stringify(error));
        core.setFailed(error);
    }
    finally {
        // Reset AZURE_HTTP_USER_AGENT
        core.exportVariable('AZURE_HTTP_USER_AGENT', prefix);
    }
}

main();