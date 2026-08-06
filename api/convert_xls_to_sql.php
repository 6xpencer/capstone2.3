<?php
/**
 * Convert 18_StandardReport.xls to SQL migration
 * This script reads the Excel file and generates SQL INSERT statements
 */

require_once __DIR__ . '/config.php';

// Check if file exists
$xlsFile = __DIR__ . '/../test-data/18_StandardReport.xls';
if (!file_exists($xlsFile)) {
    die("Error: Excel file not found at: $xlsFile\n");
}

// Read Excel file using simple XML parsing (works for .xls)
// For .xls files, we'll need to convert or use a library
// Let's create a simple CSV export approach

echo "Reading Excel file: $xlsFile\n";
echo "Please export the Excel file as CSV first, or install PHPSpreadsheet\n";
echo "Run: composer require phpoffice/phpspreadsheet\n";

// Check if PHPSpreadsheet is available
if (file_exists(__DIR__ . '/../vendor/autoload.php')) {
    require __DIR__ . '/../vendor/autoload.php';
    
    try {
        $spreadsheet = \PhpOffice\PhpSpreadsheet\IOFactory::load($xlsFile);
        $worksheet = $spreadsheet->getActiveSheet();
        $rows = $worksheet->toArray();
        
        echo "Successfully loaded Excel file\n";
        echo "Total rows: " . count($rows) . "\n\n";
        
        // Generate SQL
        $sqlFile = __DIR__ . '/../database/migrate_18_standard_report.sql';
        $sql = generateSQL($rows);
        file_put_contents($sqlFile, $sql);
        
        echo "SQL migration file created: $sqlFile\n";
        echo "Run: mysql -u root llb < database/migrate_18_standard_report.sql\n";
        
    } catch (Exception $e) {
        die("Error reading Excel: " . $e->getMessage() . "\n");
    }
} else {
    echo "\nAlternatively, convert to CSV and run the CSV importer.\n";
}

function generateSQL($rows) {
    $sql = "-- =====================================================\n";
    $sql .= "-- MIGRATION: Import Employees from 18_StandardReport.xls\n";
    $sql .= "-- Generated: " . date('Y-m-d H:i:s') . "\n";
    $sql .= "-- =====================================================\n\n";
    $sql .= "USE llb;\n\n";
    
    // Skip header row
    $header = array_shift($rows);
    
    $sql .= "-- Create temporary table for import\n";
    $sql .= "CREATE TEMPORARY TABLE temp_xls_import (\n";
    $sql .= "    employee_id VARCHAR(50),\n";
    $sql .= "    employee_name VARCHAR(100),\n";
    $sql .= "    branch VARCHAR(100),\n";
    $sql .= "    days_worked DECIMAL(5,2),\n";
    $sql .= "    overtime_hours DECIMAL(5,2),\n";
    $sql .= "    late_minutes INT,\n";
    $sql .= "    absent_days DECIMAL(5,2),\n";
    $sql .= "    leave_days DECIMAL(5,2),\n";
    $sql .= "    monthly_salary DECIMAL(12,2),\n";
    $sql .= "    position VARCHAR(100)\n";
    $sql .= ") ENGINE=MEMORY;\n\n";
    
    $sql .= "-- Insert data from Excel\n";
    $sql .= "INSERT INTO temp_xls_import VALUES\n";
    
    $values = [];
    foreach ($rows as $row) {
        if (empty($row[0])) continue; // Skip empty rows
        
        $values[] = sprintf(
            "('%s', '%s', '%s', %s, %s, %s, %s, %s, %s, '%s')",
            mysqli_real_escape_string(null, $row[0] ?? ''),  // EmployeeID
            mysqli_real_escape_string(null, $row[1] ?? ''),  // Name
            mysqli_real_escape_string(null, $row[2] ?? 'Company'),  // Branch
            floatval($row[3] ?? 0),  // Days Worked
            floatval($row[4] ?? 0),  // Overtime Hours
            intval($row[5] ?? 0),    // Late Minutes
            floatval($row[6] ?? 0),  // Absent Days
            floatval($row[7] ?? 0),  // Leave Days
            floatval($row[8] ?? 35000),  // Monthly Salary
            mysqli_real_escape_string(null, $row[9] ?? 'Staff')  // Position
        );
    }
    
    $sql .= implode(",\n", $values) . ";\n\n";
    
    // Rest of the migration logic...
    $sql .= file_get_contents(__DIR__ . '/../database/18_standard_report_payroll_seed.sql');
    
    return $sql;
}
