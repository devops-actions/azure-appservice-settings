# GitHub Action for configuring Azure App service Settings
> Note: Forked from [Azure/appservice-settings](https://github.com/Azure/appservice-settings) to add support for Node20 runtime which is now [required](https://github.blog/changelog/2023-09-22-github-actions-transitioning-from-node-16-to-node-20/).and the upstream repo is not repsonding to updates ([issues/44](https://github.com/Azure/appservice-settings/issues/44) and [issues/38](https://github.com/Azure/appservice-settings/issues/38)).
> 
> Request issues through the issues in this new repo and I will have a look!

[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/devops-actions/azure-appservice-settings/badge)](https://api.securityscorecards.dev/projects/github.com/devops-actions/azure-appservice-settings)

With the Azure App Service Actions for GitHub, you can automate your workflow to deploy [Azure Web Apps](https://azure.microsoft.com/en-us/services/app-service/web/) and configure [App settings](https://docs.microsoft.com/en-us/azure/app-service/configure-common).

Get started today with a [free Azure account](https://azure.com/free/open-source)!

This repository contains GitHub Action for [Azure App Service Settings](https://github.com/devops-actions/azure-appservice-settings) to configure App settings, connection strings and other general settings in bulk using JSON syntax on your Azure WebApp (Windows or Linux) or any of its deployment slots. 

The action works for ASP.NET, ASP.NET Core, PHP, Java, Python, Go and Node.js based web applications.

If you are looking for a Github Actions to deploy code or a customized image into an Azure Webapp, consider using [WebApps-deploy](https://github.com/Azure/webapps-deploy) action.

The definition of this Github Action is in [action.yml](https://github.com/devops-actions/azure-appservice-settings/blob/main/action.yml).

# End-to-End Sample Workflow

## Dependencies on other Github Actions

* Authenticate using [Azure Login](https://github.com/Azure/login), preferably with OIDC as described in [Log in to Azure](#log-in-to-azure)

## Create Azure Web App and deploy using GitHub Actions
1. Follow the tutorial [Azure Web Apps Quickstart](https://docs.microsoft.com/en-us/azure/app-service/overview#next-steps)
2. Pick a template from https://github.com/Azure/actions-workflow-samples depending on your Azure web app **runtime** and place the template to `.github/workflows/` in your project repository.
3. Change `app-name` to your Web app name.
4. Commit and push your project to GitHub repository, you should see a new GitHub Action initiated in **Actions** tab.

## Log in to Azure

This action has no login of its own. It uses the Azure CLI session that `azure/login` creates in an earlier step of the same job.

### Recommended: OIDC, without a stored password

With OpenID Connect (OIDC), GitHub gives the job a short-lived token and Azure trusts that token for one specific repository and branch or environment. There is no client secret to store or renew.

1. Create an app registration with a service principal, and give it access to the resource group of your Web App:

```bash
az ad app create --display-name {app-name} --query appId --output tsv
# The output is the client id, use it as {client-id} below

az ad sp create --id {client-id}

az role assignment create --assignee {client-id} --role contributor \
                          --scope /subscriptions/{subscription-id}/resourceGroups/{resource-group}
```

2. Add a federated credential, so Azure trusts the workflow. Save this as `credential.json`:

```json
{
  "name": "github-main",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:{owner}/{repo}:ref:refs/heads/main",
  "audiences": ["api://AzureADTokenExchange"]
}
```

```bash
az ad app federated-credential create --id {client-id} --parameters credential.json
```

The `subject` has to match the workflow run exactly:

* For a job that uses a GitHub environment, use `repo:{owner}/{repo}:environment:{environment-name}`.
* Repositories created, renamed or transferred after July 15, 2026 have ids in the subject, like `repo:{owner}@{owner-id}/{repo}@{repo-id}:ref:refs/heads/main`. Run `gh api repos/{owner}/{repo}/actions/oidc/customization/sub` and use the `sub_claim_prefix` it returns. See the [GitHub documentation](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims).

3. Add `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` as secrets in your GitHub repository.

4. Use them in the workflow. The job needs the `id-token: write` permission:

```yaml
# .github/workflows/configureAppSettings.yml
on:
  push:
    branches: [main]

permissions:
  id-token: write # needed to request the OIDC token
  contents: read

jobs:
  configure:
    runs-on: ubuntu-latest
    steps:
    - uses: azure/login@v3.1.1
      with:
        client-id: ${{ secrets.AZURE_CLIENT_ID }}
        tenant-id: ${{ secrets.AZURE_TENANT_ID }}
        subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}

    - uses: devops-actions/azure-appservice-settings@v2.0.0
      id: settings
      with:
        app-name: 'my-app'
        app-settings-json: '${{ secrets.APP_SETTINGS }}'

    - run: echo "The webapp-url is ${{ steps.settings.outputs.webapp-url }}"
```

### Alternative: a stored client secret

If you cannot use OIDC, create a service principal with a client secret and store the output as a secret, for example `AZURE_CREDENTIALS`. Anyone who gets hold of this secret can use it until it expires, and you have to renew it yourself.

```bash
az ad sp create-for-rbac --name {app-name} --role contributor \
                         --scopes /subscriptions/{subscription-id}/resourceGroups/{resource-group} \
                         --sdk-auth

# Replace {subscription-id}, {resource-group} and {app-name} with the subscription, resource group and name of the WebApp

# The command should output a JSON object similar to this:

{
  "clientId": "<GUID>",
  "clientSecret": "<GUID>",
  "subscriptionId": "<GUID>",
  "tenantId": "<GUID>",
  (...)
}
```

Then log in with `creds` instead of the three ids. The `id-token: write` permission is not needed:

```yaml
    - uses: azure/login@v3.1.1
      with:
        creds: '${{ secrets.AZURE_CREDENTIALS }}'
```

## Configure GitHub Secrets with App Settings and Connection Strings
For using any sensitive data/secrets like App Settings or Connection Strings within an Action, add them as [secrets](https://help.github.com/en/articles/virtual-environments-for-github-actions#creating-and-using-secrets-encrypted-variables) in the GitHub repository and then use them in the workflow. If you do not have sensitive information in the app-settings -json and connection-strings-json and do not want to set it as secret, set `mask-inputs` as false in the workflow. By default, `mask-inputs` will be true. If `mask-inputs: false` is not provided, app-settings-json and connection-strings-json will be set as secrets and masked in logs. `mask-inputs` is not applicable to general-settings-json.

You can also set `treat-empty-as-not-set: true` to skip creating or updating any settings whose value is empty or blank. This is useful when settings are dynamically composed and some values may be empty depending on environment conditions. By default, `treat-empty-as-not-set` is `false` and all settings are applied regardless of value.

Follow the steps to configure the secrets, each under your repository **Settings** > **Secrets and variables** > **Actions** > **New repository secret**:
* In the [Azure portal](https://portal.azure.com/), navigate to your app's management page. In the app's left menu, click **Configuration** > **Application settings**. To add or edit app settings in bulk, click the **Advanced edit** button.
You could copy the existing App settings and make necessary changes or create a JSON object of the following format and define a new secret variable (APP_SETTINGS):
```yaml
[
  {
    "name": "<key-1>",
    "value": "<value-1>",
    "slotSetting": false
  },
  {
    "name": "<key-2>",
    "value": "<value-2>",
    "slotSetting": false
  },
  ...
]
 ```
* In the [Azure portal](https://portal.azure.com/), navigate to your app's management page. In the app's left menu, click **Configuration** > **Application settings** > **Connection Strings**. To add or edit connection strings in bulk, click the **Advanced edit** button.
You could copy the existing App settings and make necessary changes or create a JSON object of the following format and define a new secret variable (CONNECTION_STRINGS):
```yaml
[
  {
    "name": "name-1",
    "value": "conn-string-1",
    "type": "SQLServer",
    "slotSetting": false
  },
  {
    "name": "name-2",
    "value": "conn-string-2",
    "type": "PostgreSQL",
    "slotSetting": false
  },
  ...
]
 ```
 
### Sample workflow to configure settings on an Azure Web App

```yaml
# .github/workflows/configureAppSettings.yml
on:
  push:
    branches: [main]

permissions:
  id-token: write
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
    - uses: azure/login@v3.1.1
      with:
        client-id: ${{ secrets.AZURE_CLIENT_ID }}
        tenant-id: ${{ secrets.AZURE_TENANT_ID }}
        subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}

    - uses: devops-actions/azure-appservice-settings@v2.0.0
      with:
        app-name: 'my-app'
        slot-name: 'staging'  # Optional and needed only if the settings have to be configured on the specific deployment slot
        app-settings-json: '${{ secrets.APP_SETTINGS }}' 
        connection-strings-json: '${{ secrets.CONNECTION_STRINGS }}'
        general-settings-json: '{"alwaysOn": "false", "webSocketsEnabled": "true"}' #'General configuration settings as Key Value pairs'
      id: settings

    - run: echo "The webapp-url is ${{ steps.settings.outputs.webapp-url }}"
    - run: |
        az logout
 ```

### Sample workflow to configure settings on an Azure Web App when inputs need not be masked
```yaml
# .github/workflows/configureAppSettings.yml
on:
  push:
    branches: [main]

permissions:
  id-token: write
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
    - uses: azure/login@v3.1.1
      with:
        client-id: ${{ secrets.AZURE_CLIENT_ID }}
        tenant-id: ${{ secrets.AZURE_TENANT_ID }}
        subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}

    - uses: devops-actions/azure-appservice-settings@v2.0.0
      with:
        app-name: 'my-app'
        mask-inputs: false
        slot-name: 'staging'  # Optional and needed only if the settings have to be configured on the specific deployment slot
        app-settings-json: '[{ "name": "SCM_DO_BUILD_DURING_DEPLOYMENT", "value": "1", "slotSetting": false }]'
      id: settings

    - run: echo "The webapp-url is ${{ steps.settings.outputs.webapp-url }}"
    - run: |
        az logout
 ```

### Preview the changes with a dry run

Set `dry-run: true` to see what a run would do, without writing anything to Azure:

```yaml
      with:
        app-name: 'my-app'
        app-settings-json: '${{ secrets.APP_SETTINGS }}'
        dry-run: true
```

> **Important:** `dry-run` is not in v2.0.0 or older. Those versions only warn about an unknown input and still write the settings. Use a newer release.

The log and the job summary list each setting with what would happen: `add`, `change`, `remove` or `unchanged`. They show names only, never values. For example:

```text
App settings:
  unchanged LOG_LEVEL (slot setting: no)
  change    API_URL (slot setting: yes)
  add       FEATURE_X (slot setting: would be marked)
  add       WEBSITE_ENABLE_SYNC_UPDATE_SITE (slot setting: no)
```

Good to know:

* The dry run logs in to Azure and reads the current settings, so it needs the same login and permissions as a real run.
* Settings that exist in Azure but are not in your input stay as they are, and are not listed.
* `WEBSITE_ENABLE_SYNC_UPDATE_SITE` is in the list because this action sets it whenever it updates app settings.
* `remove` only happens for an app setting that is in the input without a `value`.
* `slotSetting: true` marks a setting as slot setting. `slotSetting: false` does not take that mark away.
* With `treat-empty-as-not-set: true`, settings with an empty value are left out of the preview, just like in a real run.

Azure App Service Settings Action is supported for the Azure public cloud as well as Azure government clouds ('AzureUSGovernment' or 'AzureChinaCloud') and Azure Stack ('AzureStack') Hub. Before running this action, login to the respective Azure Cloud  using [Azure Login](https://github.com/Azure/login) by setting appropriate value for the `environment` parameter.

# Contributing

This project welcomes contributions and suggestions.  Most contributions require you to agree to a
Contributor License Agreement (CLA) declaring that you have the right to, and actually do, grant us
the rights to use your contribution. For details, visit https://cla.opensource.microsoft.com.

When you submit a pull request, a CLA bot will automatically determine whether you need to provide
a CLA and decorate the PR appropriately (e.g., status check, comment). Simply follow the instructions
provided by the bot. You will only need to do this once across all repos using our CLA.

This project has adopted the [Microsoft Open Source Code of Conduct](https://opensource.microsoft.com/codeofconduct/).
For more information see the [Code of Conduct FAQ](https://opensource.microsoft.com/codeofconduct/faq/) or
contact [opencode@microsoft.com](mailto:opencode@microsoft.com) with any additional questions or comments.
