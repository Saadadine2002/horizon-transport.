# Horizon Transport

## Essai sur ordinateur
1. Installer Node.js 24 ou plus récent.
2. Dans ce dossier :
   - Windows (PowerShell) : `$env:ADMIN_PASSWORD="VotreMotDePasseLong"; node server.js`
   - Linux / Mac : `ADMIN_PASSWORD="VotreMotDePasseLong" node server.js`
3. Ouvrir http://localhost:3000 avec Chrome, Edge ou Firefox. Identifiant : `admin`.

## Mise en service (ordinateurs et Android)
Le serveur n'écoute que sur la machine locale. Placez-le sur un serveur avec un nom de domaine, derrière un proxy HTTPS, par exemple Caddy :
`caddy reverse-proxy --from agence.votre-domaine.com --to localhost:3000`
Sur Android : ouvrir l'adresse dans Chrome, menu, « Ajouter à l'écran d'accueil ».

## Rôles
- admin : tout, dont les comptes
- gestionnaire : voyages, bus, chauffeurs, passagers, colis
- agent : ajoute et modifie passagers et colis, consulte le reste

## Recherche, historique et rapports
- Dans « Passagers », rechercher avec le nom, le téléphone ou le code `B-ID`. Chaque billet affiche sa validité selon le voyage, la capacité du bus et l’unicité du siège, ainsi que le nom de l’utilisateur qui l’a enregistré. Après l’ajout d’un passager, son billet s’ouvre pour impression ; un bouton permet aussi de le réimprimer depuis la liste.
- « Rapports » affiche les comptes par voyage et les recettes des billets valides et permet l’impression ou l’enregistrement en PDF.
- « Historique », réservé aux administrateurs et gestionnaires, conserve les créations, modifications et suppressions ainsi que leur auteur. Les anciennes opérations restent visibles, mais leurs détails ne peuvent pas être reconstitués.

## Suivi GPS des bus
- Dans « Suivi GPS », un administrateur ou gestionnaire crée un lien temporaire pour le voyage et le transmet au chauffeur par WhatsApp ou téléphone. Créer un nouveau lien révoque le précédent ; chaque lien expire après 72 heures.
- Le chauffeur ouvre le lien sur son téléphone, choisit son état d’avancement et autorise le GPS. La position est envoyée au serveur au plus toutes les 10 secondes ; la carte du gestionnaire se rafraîchit toutes les 5 secondes. Le chauffeur peut arrêter le partage à tout moment.
- Le serveur écoute uniquement sur la machine locale par défaut. Pour que les chauffeurs ouvrent leurs liens à distance, déployez l’application derrière un domaine HTTPS (voir « Mise en service »).
- Le GPS du téléphone exige HTTPS en production. Les tuiles OpenStreetMap sont fournies par un service public tiers ; ses serveurs voient les zones cartographiques demandées. L’application ne transmet pas les coordonnées GPS par une API à OpenStreetMap.
- Seule la dernière position est conservée ; elle est effacée à l’expiration du lien. Modifier le voyage ou révoquer le lien arrête aussi le partage et efface la position.

## Sauvegarde
Arrêter le serveur puis copier `agence.db` (et les fichiers `agence.db-*` s'ils existent) chaque jour, sur un autre support.
