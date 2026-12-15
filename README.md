# DAE à proximité

Application web gratuite qui trouve en quelques secondes le défibrillateur (DAE) le plus proche, à partir de la **base nationale Géo'DAE**. Elle intègre aussi un guide « arrêt cardiaque » et des fiches de gestes qui sauvent.

- Gratuite, sans compte, sans publicité, sans cookie, sans mesure d'audience.
- S'installe sur l'écran d'accueil (application web progressive) grâce au bouton « Installer » : installation directe sur Android, mode d'emploi pas à pas sur iPhone. Fonctionne hors connexion.
- Hébergement gratuit sur GitHub Pages, données actualisées automatiquement chaque jour.

Adresse : **https://defibrillateur.qsenord.com**
Raccourci vers le mode urgence : `https://defibrillateur.qsenord.com/#urgence`
Application proposée par [QSE NORD](https://www.qsenord.com).

## Fonctions

| Fonction | Détail |
|---|---|
| DAE le plus proche | Distance, temps à pied (ou en voiture au-delà de 1,5 km), direction, étage, emplacement exact |
| Recommandation | Le DAE **accessible maintenant** est privilégié s'il n'est pas beaucoup plus loin que le plus proche |
| Horaires | Interprétation des horaires Géo'DAE (format OpenStreetMap), jours fériés français et fermetures saisonnières (99,8 % des fiches) |
| Itinéraire | Ouvre Plans (iPhone) ou Google Maps (Android, ordinateur) en mode piéton |
| Guidage | Flèche orientée par la boussole du téléphone, distance mise à jour en marchant |
| Mode arrêt cardiaque | Alerter, Masser, Défibriller ; métronome à 110/min avec son, vibration et compteur 30 ; écran maintenu allumé ; DAE le plus proche à envoyer à un témoin |
| Ma position | Adresse et coordonnées GPS à lire aux secours, bouton copier |
| Recherche d'adresse | Si la localisation est refusée ou pour préparer une zone |
| Carte | Fond Plan IGN v2 (Géoplateforme, libre et gratuit) |
| Gestes qui sauvent | Arrêt cardiaque, perte de connaissance, étouffement, hémorragie, bien passer l'alerte, numéros d'urgence (15, 18, 112, 114) |
| Hors connexion | Zones consultées conservées ; « Enregistrer ma zone » télécharge 15 km autour de soi, et la zone se remet à jour automatiquement |

## Données

Source : [Géo'DAE – Base nationale des défibrillateurs](https://www.data.gouv.fr/fr/datasets/geodae-base-nationale-des-defibrillateurs/), Atlasanté / ministère chargé de la Santé, Licence Ouverte 2.0. La base est prévue par la loi du 28 juin 2018 et l'arrêté du 29 octobre 2019.

Le script `tools/build-dae-data.mjs` :

1. télécharge l'export CSV (~80 Mo, environ 194 000 fiches) ;
2. écarte les DAE hors service, absents ou supprimés, les doublons, les fiches « mises en doute » et les coordonnées hors du territoire (environ 13 000 fiches au total) ;
3. considère `Mo-Su off` (58 % des fiches) comme « horaires non renseignés » et non comme « fermé » ;
4. découpe la France en zones d'environ 5 km et produit un petit index. Le téléphone ne télécharge que les zones utiles : en général moins de 100 Ko ;
5. **refuse de publier** si moins de 50 000 DAE sont retenus ou si le nombre chute de plus de 15 % par rapport à la version en ligne. Le site garde alors la version précédente.

## Sécurité et protection

- **Politique de sécurité du contenu (CSP)** stricte : aucun script externe ni script en ligne. Seuls le site lui-même et l'IGN sont autorisés.
- Leaflet (carte) est **hébergé dans le dépôt** (version 1.9.4) : aucune dépendance à un serveur tiers.
- Les textes issus de la base sont insérés uniquement comme texte (`textContent`), jamais comme HTML : une fiche malveillante ne peut pas injecter de code.
- **Vie privée** : la position est traitée uniquement sur le téléphone. Seules les adresses saisies, et la position quand on affiche « Ma position », partent vers le service public de géocodage de l'IGN.
- Les données ne sont pas stockées dans le dépôt : elles sont reconstruites à chaque publication par GitHub Actions, avec des droits minimaux (lecture seule pour la construction).
- Le cache hors connexion porte l'identifiant de chaque version : une nouvelle version remplace toujours l'ancienne.

## Mise en route (une seule fois)

1. GitHub → Settings → General → Danger Zone → **Change visibility → Public**. GitHub Pages est gratuit pour les dépôts publics.
2. GitHub → **Settings → Pages → Source : « GitHub Actions »**.
3. Même page → **Custom domain : `defibrillateur.qsenord.com`** → Save, puis cocher **Enforce HTTPS** dès que c'est proposé.
4. Chez Wix (Domaines → qsenord.com → Enregistrements DNS) : ajouter un **CNAME** dont l'hôte est `defibrillateur` et la valeur `snouf59.github.io`.
5. Onglet **Actions → « Publication du site » → Run workflow**.

Ensuite, tout est automatique : publication à chaque modification de `main` et actualisation des données chaque nuit.

## Développement local

```bash
node tools/build-dae-data.mjs --out data   # télécharge et prépare les données
node tools/test-dae.mjs                                    # tests
python3 -m http.server 8000                                # puis http://localhost:8000/
```

## Avertissement

Application indépendante et non officielle. Elle ne remplace ni l'appel aux secours ni une formation aux premiers secours. Les informations sur les DAE sont déclarées par leurs exploitants. Une erreur se signale sur le [portail Géo'DAE](https://geodae.atlasante.fr/apropos).
