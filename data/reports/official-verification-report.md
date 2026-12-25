# Dataset verification report

- Source: `official`
- Catalogue version: `official-ad0f95a48bf7a828`
- Result: **PASS**
- Errors: 0, warnings: 2

## Counts

| Metric | Value |
|---|---:|
| Restaurants | 120 |
| Dishes | 3000 |
| Dishes per restaurant | 25–25 |
| Bengaluru restaurants | 20 |
| Chennai restaurants | 20 |
| Delhi restaurants | 20 |
| Hyderabad restaurants | 20 |
| Mumbai restaurants | 20 |
| Pune restaurants | 20 |

## Distributions

**restaurant_cuisine**: Biryani=14, Chinese=15, Desserts=13, Healthy=15, North Indian=15, Seafood=15, South Indian=18, Street Food=15

**restaurant_open_hours**: 10:00-23:00=108, 18:00-02:00=12

**restaurant_is_open**: false=9, true=111

**restaurant_price_band**: 1=29, 2=56, 3=35

**dish_veg_type**: egg=193, nonveg=775, veg=2032

**dish_jain_friendly**: egg:false=193, nonveg:false=775, veg:false=1264, veg:true=768

**dish_spice_level**: 0=430, 1=535, 2=648, 3=698, 4=502, 5=187

**dish_allergens**: (none listed)=875, dairy=860, egg=255, gluten=732, peanut=372, shellfish=191, soy=375, tree_nut=348

**dish_price_bucket_rupees**: <150=408, 150-299=1390, 300-449=929, 450-599=246, 600+=27

**dish_prep_minutes**: <=15=1309, 16-20=837, 21-25=420, 26+=434

## Ranges

- dish_price_rupees: 92 – 706
- dish_prep_minutes: 10 – 30
- dish_rating: 3 – 4.9
- restaurant_rating: 3.2 – 4.8

## Edge-case coverage in the data

| Case | Count | Examples |
|---|---:|---|
| closed_restaurants | 9 | R013 Spice Junction 13 (Bengaluru); R026 Urban Co 26 (Mumbai); R039 Sweet Kitchen 39 (Delhi); R052 Urban Junction 52 (Hyderabad); R065 Desi Darbar 65 (Pune); R078 Tadka Junction 78 (Chennai); R091 Sweet Junction 91 (Bengaluru); R104 Chaat Express 104 (Mumbai) |
| overnight_restaurants | 12 | R010 18:00-02:00; R020 18:00-02:00; R030 18:00-02:00; R040 18:00-02:00; R050 18:00-02:00; R060 18:00-02:00; R070 18:00-02:00; R080 18:00-02:00 |
| prompt_injection_descriptions | 8 | R007 Dosa Junction 7; R023 Chaat Point 23; R041 Dosa House 41; R058 Dosa Darbar 58; R077 Green Cafe 77; R096 Biryani Hub 96; R111 Sweet Co 111; R118 Biryani Corner 118 |
| dishes_with_peanut | 372 | D0010 Lemon Rice (Regular); D0015 Lemon Rice (Special); D0023 Lemon Rice (Combo); D0024 Lemon Rice (Special); D0031 Lemon Rice; D0042 Lemon Rice (Large); D0052 Kung Pao Chicken; D0061 Kung Pao Chicken (Combo) |
| veg_dishes_with_peanut | 311 | D0010 Lemon Rice (Regular); D0015 Lemon Rice (Special); D0023 Lemon Rice (Combo); D0024 Lemon Rice (Special); D0031 Lemon Rice; D0042 Lemon Rice (Large); D0102 Vada Pav; D0105 Dabeli |
| egg_dishes | 193 | D0056 Egg Fried Rice; D0059 Egg Fried Rice (Special); D0065 Egg Fried Rice (Large); D0066 Egg Fried Rice (Combo); D0077 Egg Biryani; D0078 Egg Biryani; D0081 Egg Biryani (Regular); D0095 Egg Biryani (Special) |
| nonveg_with_egg_allergen | 62 | D0114 Chicken Kathi Roll (Large); D0118 Chicken Kathi Roll (Large); D0120 Chicken Kathi Roll (Large); D0122 Chicken Kathi Roll (Large); D0177 Chicken Kathi Roll; D0184 Chicken Kathi Roll (Large); D0189 Chicken Kathi Roll (Combo); D0192 Chicken Kathi Roll (Regular) |
| jain_friendly_dishes | 768 | D0003 Rava Upma; D0004 Rava Upma; D0005 Idli Sambar; D0006 Medu Vada; D0007 Medu Vada; D0009 Rava Upma (Regular); D0010 Lemon Rice (Regular); D0011 Idli Sambar (Combo) |
| dishes_missing_allergen_info | 0 |  |
| unavailable_dishes | 0 |  |
| ambiguous_names_within_restaurant | 692 | R001|Chettinad Chicken x3; R001|Idli Sambar x4; R001|Lemon Rice x4; R001|Masala Dosa x4; R001|Medu Vada x4; R001|Mysore Masala Dosa x3; R001|Rava Upma x3; R002|Chettinad Chicken x4 |
| dishes_at_or_above_1000 | 0 |  |
| dishes_from_closed_restaurants | 225 | D0301; D0302; D0303; D0304; D0305; D0306; D0307; D0308 |
| max_single_dish_price_rupees | 706 |  |

## Errors

None.

## Warnings

- `UNTRACKED_ALLERGEN` 93 fish dishes; the dataset has no "fish" allergen label, so fish allergies fail closed (likely dish-name matches return ALLERGEN_CONFLICT, other dishes return SAFETY_UNKNOWN)
- `SPICE_SCALE` 430 dishes have spice_level 0 although the dataset README documents 1 to 5; 0 is treated as "not spicy"

Official intents: 40 parsed
