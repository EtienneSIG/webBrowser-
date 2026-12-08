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

Le lecteur PDF intégré utilise le moteur Chromium. Pour les fichiers locaux,
seul le sélecteur natif ouvre un fichier `.pdf` ; son en-tête est contrôlé, mais
ce contrôle n'est ni une analyse antivirus ni une validation complète du PDF.
L'IPC n'accepte aucun chemin. Un protocole privé `papa-pdf:` diffuse seulement
les documents sélectionnés, sous une adresse aléatoire valable jusqu'à la
fermeture de leur onglet ou du navigateur. Les réponses ne sont pas exposées
aux requêtes CORS des sites et ne transmettent pas de référent. Le protocole
`file:` reste bloqué et l'isolation des vues n'est pas désactivée.
Les chemins locaux ne sont pas ajoutés à l'historique, aux favoris Internet,
aux rapports ou à l'agent. Le lecteur n'est pas un éditeur de PDF.

Le mot de passe d'administration est dérivé avec scrypt et stocké localement ;
il s'agit d'une protection d'interface, pas d'une protection contre une personne
ayant accès au compte Windows ou aux fichiers locaux. Les protections d'accès
du compte Windows restent indispensables.
La gestion des favoris (ajout, modification, suppression, classement, tuiles
d'accueil et import) et des téléchargements est accessible sans ce mot de passe,
uniquement depuis l'interface locale. Les appels IPC restent validés et interdits
aux pages Web. Pour l'ajout rapide par l'étoile, le processus principal lit
lui-même l'adresse HTTP(S) et le titre de l'onglet. La sécurité, les rapports et
la configuration de conservation restent protégés. Un favori conserve l'adresse complète de
la page, paramètres et fragment compris, uniquement dans la base locale.
L'accueil classe jusqu'à huit favoris à partir de compteurs locaux d'ouvertures
et de leur dernière utilisation. Il ne conserve pas de nouvelle liste de
navigation et ne transmet pas ces compteurs aux rapports ou à l'agent.
Effacer l'historique réinitialise ces compteurs ; modifier l'adresse d'un favori
réinitialise son utilisation et le supprimer efface le compteur associé.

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
