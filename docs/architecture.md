# Architecture et état du projet

## Audit initial

Le dépôt initial contenait uniquement un README. Il n'y avait donc ni application,
ni interface, ni dépendance, ni composant existant à réutiliser. Le skill
Impeccable n'était pas disponible : aucun audit Impeccable n'a été réalisé.

## Architecture

```text
Interface locale React ── preload limité ── processus principal Electron
                                              ├── WebContentsView isolée ── Web
                                              ├── favoris, historique, téléchargements et événements SQLite
                                              ├── importateurs locaux
                                              └── rapports locaux
Agent Windows indépendant ── événements JSON ── import local borné et dédoublonné
```

Le rendu des sites est séparé de l'interface locale. Seul le processus principal
accède aux fichiers et à la base ; les appels IPC sont limités et validés. Les
pages consultées ne reçoivent pas le preload de l'interface. L'authentification
administrateur est locale et distincte de celle des sites.

Le socle utilise `electron/` pour le processus principal, le preload et les
importateurs ; `src/` pour l'interface React ; `tests/` pour les tests locaux ;
et `docs/` pour la documentation. Cette organisation pourra être étendue à
un agent Windows indépendant sans donner aux pages Web accès à ses données.

## Modèle des données

Les favoris forment un arbre ordonné de dossiers, liens et séparateurs ; les
liens conservent leur nom, URL et métadonnées disponibles. Les favoris et les
tuiles sont séparés : réordonner une tuile ne modifie pas l'arbre importé.

Les événements SQLite ont un identifiant unique, une date UTC, un type, une
source, une description, un niveau et un état. Ils sont indexés par date et type.
La purge est transactionnelle et applique la limite de stockage en préservant
en priorité les événements critiques. Par défaut, la durée est de 30 jours,
ou 180 jours pour les événements critiques. Les recommandations des rapports
sont reliées à des identifiants d'événements ; l'historique de navigation
réside dans une base distincte et n'est pas consultable depuis le module de rapports.

## Risques et validation restante

Les formats internes des navigateurs sources peuvent évoluer et les fichiers
actifs peuvent être verrouillés. La disponibilité des journaux Windows dépend
des règles et permissions du poste. Tester le poste cible, notamment les
sites représentatifs, les droits de collecte, l'arrêt brutal et l'accessibilité.
Une distribution grand public nécessite encore la signature des binaires,
une chaîne de mise à jour avec vérification et une stratégie de retour arrière.
