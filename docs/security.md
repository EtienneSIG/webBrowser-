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

Ce socle n'a pas fait l'objet d'un audit de sécurité indépendant et ne fournit
pas de système de surveillance, d'antivirus ou de mise à jour sécurisée.
