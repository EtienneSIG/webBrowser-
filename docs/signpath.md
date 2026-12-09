# Preparer la signature gratuite avec SignPath

## Etat actuel

La licence du projet est MIT. Le depot a ete rendu public avec autorisation
le 9 decembre 2026, apres un controle local des secrets du contenu et de
l'historique qui n'en a pas detecte ; ce controle n'est pas une garantie exhaustive.
Aucune demande de signature, inscription ou autorisation d'acces SignPath
n'a ete effectuee.
Les executables d'essai existants restent **non signes**.

SignPath Foundation propose la signature gratuite aux projets open source
acceptes, pas aux projets qui restent prives. L'ajout d'une licence et du workflow
ne garantit ni l'acceptation du projet ni la disparition des alertes SmartScreen.
Cette integration prepare une archive portable, **pas un installateur NSIS**.
Le parcours avec un certificat PFX reste disponible dans le guide de deploiement.

## Avant toute activation

1. Verifier le contenu et l'historique du depot, les droits sur le code et les
   licences des dependances. Les composants tiers conservent leurs licences.
   Le passage du depot en public a ete autorise et effectue.
2. Deposer une candidature sur <https://signpath.org/apply> et attendre son
   acceptation. Lire les conditions : <https://signpath.org/terms.html>.
   Aucun compte ni contrat n'est cree par ce workflow.
3. Avec autorisation, relier le projet au Trusted Build System GitHub et
   installer l'application SignPath uniquement sur le depot concerne.
   Configurer MFA, les auteurs, relecteurs et approbateurs, les restrictions de
   branche et une politique de production avec approbation manuelle.
4. Completer une politique publique de signature avec l'attribution SignPath,
   les personnes responsables et une declaration de confidentialite conforme
   au comportement reel de l'application. Ne pas annoncer une signature
   fournie par la fondation avant son acceptation.
5. Creer l'environnement GitHub `signpath-production`, limiter les deploiements
   a `main` et imposer un approbateur. Ne pas se contenter de creer
   l'environnement : ses protections doivent etre configurees.

Dans cet environnement, ajouter le secret `SIGNPATH_API_TOKEN`, reserve a un
soumetteur du projet, et les variables suivantes, fournies ou confirmees dans
SignPath :

| Variable | Valeur |
| --- | --- |
| `SIGNPATH_ORGANIZATION_ID` | Identifiant de l'organisation |
| `SIGNPATH_PROJECT_SLUG` | Slug du projet accepte |
| `SIGNPATH_SIGNING_POLICY_SLUG` | Politique de production avec approbation |
| `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` | Configuration de l'archive ci-dessous |
| `SIGNPATH_PUBLISHER` | Sujet complet exact du certificat de production attendu |

Ne pas copier le sujet d'un certificat recu sans verification : le confirmer
depuis la configuration de confiance de SignPath. Aucun PFX ni certificat prive
n'est necessaire dans le depot ou sur le poste de developpement.

## Configuration d'artefact a faire approuver dans SignPath

Le workflow GitHub charge une archive ZIP dont la racine contient
`PapaBrowser.exe` et `resources`. Configurer explicitement les trois fichiers
issus du projet, sans signer les DLL tierces de Chromium ou .NET :

```xml
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <parameters>
    <parameter name="version" required="true" />
  </parameters>
  <zip-file>
    <pe-file path="PapaBrowser.exe" product-name="PapaBrowser" product-version="${version}">
      <authenticode-sign/>
    </pe-file>
    <pe-file path="resources/agent/Papa.WindowsAgent.exe" product-name="PapaBrowser" product-version="${version}">
      <authenticode-sign/>
    </pe-file>
    <pe-file path="resources/agent/Papa.WindowsAgent.dll" product-name="PapaBrowser" product-version="${version}">
      <authenticode-sign/>
    </pe-file>
  </zip-file>
</artifact-configuration>
```

Cette configuration est un modele a valider avec SignPath sur le premier
artefact reel ; elle n'a pas ete enregistree ni acceptee par le service.
Les metadonnees de l'agent sont alignees sur `package.json` lors du build CI.
La verification locale exige une chaine Authenticode valide et le sujet
attendu pour chacun de ces trois fichiers avant de publier l'artefact signe.

## Construction et demande

Le workflow existant **Papa Browser Windows** conserve ses tests et son
artefact non signe. Ses installations npm utilisent le miroir Microsoft
`https://packagefeedproxy.microsoft.io/npm/`.
Lors des derniers essais locaux, Electron 45.6.1 et tar 8.1.5 n'etaient pas
disponibles sur ce miroir : leur disponibilite doit etre retablie, ou un
changement de versions approuve, avant de pouvoir construire cette version en CI.
Les essais locaux avec Electron 45.5.0 ne remplacent pas cette construction.

Une fois tous les prerequis remplis et les modifications publiees avec accord :

1. Lancer manuellement le workflow sur `main` avec l'option `signpath` activee.
   Une demande sur un depot prive ou une autre branche echoue avant le build.
2. Approuver le deploiement dans l'environnement GitHub protege, puis la demande
   dans SignPath. Le jeton n'est fourni qu'au job de signature, apres les tests.
   Ce lancement transmet l'archive de build et ses metadonnees a SignPath.
3. Recuperer `PapaBrowser-Windows-x64-signe-SignPath` dans les artefacts du run
   uniquement apres la verification des signatures. Extraire toute l'archive.

Une construction ordinaire ne contacte jamais SignPath. Aucun echec de signature
ne produit un artefact portant le nom « signe ». Le workflow ne cree aucune
release GitHub et ne modifie pas la visibilite du depot. Les anciens ZIP ne sont
pas signes retroactivement.

References : [integration GitHub](https://docs.signpath.io/trusted-build-systems/github)
et [configuration des artefacts](https://docs.signpath.io/artifact-configuration/examples).
