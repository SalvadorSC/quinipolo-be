/**
 * Whole years since `birthday`, using the same calendar rules as the web app.
 * Returns null when the value is missing or not a real date.
 */
function ageFromBirthday(birthday) {
  if (birthday == null || birthday === "") return null;
  const birthDate = new Date(birthday);
  if (Number.isNaN(birthDate.getTime())) return null;

  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getDate() < birthDate.getDate())
  ) {
    age -= 1;
  }
  return age;
}

function isAtLeast18(birthday) {
  const age = ageFromBirthday(birthday);
  return age !== null && age >= 18;
}

module.exports = { ageFromBirthday, isAtLeast18 };
