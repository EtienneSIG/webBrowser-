# Sécurité et limites

L'interface locale utilise un preload minimal, l'isolation du contexte, le
sandbox et aucune intégration Node. Les sites Web utilisent une vue séparée sans
preload ni accès à l'administration ; les appels IPC sont réservés à l'interface
locale. Les permissions et fenêtres surgissantes sont refusées par défaut.
Les fichiers de favoris sont traités comme des données, jamais exécutés, et les
liens importés sont limités à HTTP(S). L'import ne modifie pas les profils
sources et ne collecte ni mots de passe, ni cookies, ni sessions.
Pour Firefox, une copie temporaire privée de `places.sqlite` et de son journal
WAL peut néanmoins contenir de l'historique, car Firefox partage ce fichier
entre plusieurs fonctions. Seules les données des favoris sont lues ; les
copies temporaires sont supprimées après traitement normal ou erreur, mais un
arrêt brutal peut les laisser sur disque. Elles ne sont pas transmises.

Le mot de passe d'administration est dérivé avec scrypt et stocké localement ;
il s'agit d'une protection d'interface, pas d'une protection contre une personne
ayant accès au compte Windows ou aux fichiers locaux. Les protections d'accès
du compte Windows restent indispensables.

Les téléchargements sont enregistrés après le choix d'un emplacement ; le
navigateur permet de retrouver le fichier, mais ne l'exécute pas. L'agent
facultatif ne remplace pas l'antivirus : il lit les événements disponibles
et transmet à l'application uniquement les types allowlistés. Pour rapprocher
une exécution d'un téléchargement récent, il reçoit un condensat du chemin de
destination, pas l'URL, les cookies, l'historique ni le contenu du fichier.

Cette version n'a pas fait l'objet d'un audit de sécurité indépendant.
L'archive d'essai est non signée et ne dispose pas de mises à jour.
La mise à jour automatique n'est pas activée : la bibliothèque stable étudiée
ne garantit pas la vérification de signature dans tous les cas. Les conditions
de sécurité et les tests nécessaires sont décrits dans
[`electron/updates/README.md`](../electron/updates/README.md).
Papa Browser n'intègre pas de gestionnaire de mots de passe. L'ouverture
volontaire d'une page dans le navigateur habituel en transmet l'adresse entière,
éventuels paramètres compris, après confirmation de l'utilisateur.
