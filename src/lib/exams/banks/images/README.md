# Exam question images

A bank question with `"image": "<name>"` shows `<name>.png` / `.jpg` / `.jpeg` / `.webp` / `.gif` from this folder above
the question. Until the file is here, that question is left out of the exam (the bot logs which ones at startup), so
adding a file switches its question on after the next restart.

Members never see these file names: the bot uploads every image as `question.<ext>`.

Keep each file under 9.5MB (Discord's bot upload limit is 10MB). A JPG or WebP of around 1–2MB loads fastest in DMs,
so convert the big 2432×1382 PNG screenshots. Crop out anything that gives the answer away, such as a location name
on screen.

## Trainee exam (trainee.json)

| File name           | Question | Handbook card (Trello)                    | Which picture                          |
| ------------------- | -------- | ----------------------------------------- | -------------------------------------- |
| dockyard            | 105      | Key Locations → Dockyard                  | Dockyard.png                           |
| logistics-depot     | 106      | Key Locations → Logistics Depot           | LogisticDepot.png                      |
| rcp-a               | 107      | Key Locations → Reserve Checkpoint A      | image7.png (ground view, not the map)  |
| geothermal-plant    | 108      | Key Locations → Geothermal Plant          | geo1.png                               |
| hsp                 | 109      | Key Locations → High Security Pen         | image1.png                             |
| radio-tower         | 110      | Department Information → Radio Tower #1   | image5.png (the tower itself)          |
| gas-station         | 111      | Key Locations → Gas station               | gas.png                                |
| resource-receptacle | 112      | Miscellaneous → Resource Receptacle       | resourcedepot.png                      |
| cabinets            | 113      | Miscellaneous → Medical & Food Cabinets   | the screenshot showing both cabinets   |
| sensor-mine         | 114      | Equipment & Vehicles → Sensor Mine        | Sensormine.png (the item, no name)     |
| engineer-tablet     | 115      | Equipment & Vehicles → Engineer Tablet    | image2.png (the tablet screen)         |
| flare-gun           | 116      | Equipment & Vehicles → Flare Gun          | the item picture                       |
| geothermal-suit-pack| 117      | Equipment & Vehicles → Geothermal Suit Pack | the crate picture                    |
| response-unit       | 118      | Equipment & Vehicles → Response unit      | the vehicle picture                    |
| staff-jeep          | 119      | Equipment & Vehicles → Staff Jeep         | the vehicle picture                    |
| fuel-truck          | 120      | Equipment & Vehicles → Fuel Truck         | the vehicle picture                    |
| bad-build-cables    | 121      | Department Information → Deployables      | 2nd "bad building" picture (cable mess) |
| bad-build-blocked-entrance | 122 | Department Information → Deployables   | 1st "bad building" picture (blocked Abandoned Atrium) |
| reserve-overalls    | 123      | Gear → Reserve Overalls                   | the uniform picture                    |

The equipment, vehicle and gear pictures on the Trello cards are item cards. If one has the item's name printed on it,
crop the name out or the question answers itself.
