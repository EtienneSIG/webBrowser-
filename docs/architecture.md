# Architecture et état du projet

## Audit initial

Le dépôt initial contenait uniquement un README. Il n'y avait donc ni application,
ni interface, ni dépendance, ni composant existant à réutiliser. Le skill
Impeccable n'était pas disponible : aucun audit Impeccable n'a été réalisé.

## Architecture cible

```text
Interface locale React ── preload limité ── processus principal Electron
                                              ├── WebContentsView isolée ── Web
                                              ├── favoris et événements SQLite
                                              ├── importateurs locaux
                                              └── rapports locaux
Agent Windows indépendant ── collecte limitée ── stockage local
```

Le rendu des sites est séparé de l'interface locale. Seul le processus principal
accède aux fichiers et à la base ; les appels IPC sont limités et validés. Les
pages consultées ne reçoivent pas le preload de l'interface. L'authentification
administrateur est locale et distincte de celle des sites.

Le socle utilise `electron/` pour le processus principal, le preload et les
importateurs ; `src/` pour l'interface React ; `tests/` pour les tests locaux ;
et `docs/` pour la documentation. Cette organisation pourra être étendue à
un agent Windows indépendant sans donner aux pages Web accès à ses données.

## Modèle cible

Les favoris forment un arbre ordonné de dossiers, liens et séparateurs ; les
liens conservent leur nom, URL et métadonnées disponibles. Les événements
devraient avoir un identifiant unique, une date UTC, un type, une source, une
description, un niveau et un état. Les index par date et type, les transactions,
la purge (30 jours, 180 jours pour les événements critiques) et une limite de
stockage devront être vérifiés avant de considérer la journalisation opérationnelle.

## Plan et risques

1. Construire le socle isolé et l'importation des favoris.
2. Compléter la navigation et les fonctions de gestion des favoris.
3. Ajouter administration, événements, conservation et rapports hors ligne.
4. Implémenter et tester l'agent Windows et son canal local sécurisé.
5. Valider sur Windows 11 les sessions, téléchargements, Defender, l'arrêt brutal,
   les performances, l'accessibilité et les sites représentatifs.
6. Préparer distribution signée et mises à jour vérifiées avec retour arrière.

Le présent socle ne doit pas être considéré comme un navigateur prêt à être
déployé. Les fonctions absentes et les vérifications en attente sont recensées
dans le README. Les formats internes des navigateurs peuvent évoluer et les
fichiers actifs peuvent être verrouillés ou changer pendant leur lecture.
La disponibilité réelle de .NET 10 sur Windows, les capacités Electron de
gestion des identifiants, les politiques de cookies, et les garanties de
distribution et de mise à jour nécessitent une validation dédiée ; aucun
gestionnaire de mots de passe ni agent n'est supposé fonctionner par défaut.
